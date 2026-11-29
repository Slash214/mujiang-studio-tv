// Run as a DevTools Snippet in a private copy of the OLD browser profile.
(async () => {
    const scope = localStorage.getItem("infinite-canvas:active-user-scope") || "guest";
    const dest = await showDirectoryPicker({ mode: "readwrite" });
    for await (const ignored of dest.keys()) throw new Error("Choose an empty directory");
    const request = (req) => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    const opening = indexedDB.open("infinite-canvas");
    opening.onupgradeneeded = () => opening.transaction.abort();
    const db = await request(opening);
    const stores = ["app_state", "image_files", "media_files"].filter(name => db.objectStoreNames.contains(name));
    if (!stores.includes("app_state")) throw new Error("Missing old-origin app_state");
    const tx = db.transaction(stores, "readonly");
    const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
    function media(store) {
        if (!stores.includes(store)) return Promise.resolve([]);
        return new Promise((resolve, reject) => {
            const rows = [];
            const req = tx.objectStore(store).openCursor();
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
                const cursor = req.result;
                if (!cursor) return resolve(rows);
                const key = String(cursor.key);
                const first = key.indexOf(":");
                const last = key.lastIndexOf(":");
                if (first > 0 && last > first && last < key.length - 1 && key.slice(first + 1, last) === scope) {
                    rows.push({ key, blob: cursor.value });
                }
                cursor.continue();
            };
        });
    }
    const state = (name) => request(tx.objectStore("app_state").get(
        "infinite-canvas:" + name + ":user:" + scope)).then(v => v == null ? null : JSON.parse(v));
    const [assets, drafts, folders, images, files] = await Promise.all([
        state("asset_store"), state("asset_store_drafts"), state("asset-folders"),
        media("image_files"), media("media_files"), done,
    ]);
    db.close();
    async function write(name, data) {
        const file = await dest.getFileHandle(name, { create: true });
        const writer = await file.createWritable();
        await writer.write(data);
        await writer.close();
    }
    const blobs = [];
    for (const { key, blob } of [...images, ...files]) {
        if (!(blob instanceof Blob)) continue;
        const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
        const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
        await write(sha256, blob);
        blobs.push({ key, sha256, size: blob.size, mime: blob.type });
    }
    await write("snapshot.json", JSON.stringify({
        version: 1, origin: location.origin, scope, assets, drafts, folders: folders ?? [], blobs,
    }));
})()
