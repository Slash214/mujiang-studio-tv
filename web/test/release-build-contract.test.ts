import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runIsolatedPool, selectShard } from "../scripts/run-test-suite.mjs";

const root = resolve(import.meta.dir, "../..");

describe("desktop release build contract", () => {
    test("prepares generated plugin packages before the backend CI suite", () => {
        const workflow = readFileSync(resolve(root, ".github/workflows/quality.yml"), "utf8");
        const packageBuild = workflow.indexOf("sh ../plugin-packages/build-packages.sh");
        const goTest = workflow.indexOf("go test ./...");

        expect(packageBuild).toBeGreaterThan(-1);
        expect(goTest).toBeGreaterThan(packageBuild);
        expect(workflow).toContain("cache-dependency-path: backend/go.sum");
        expect(workflow).not.toContain("Payment plugin artifacts");
        expect(workflow).not.toContain("verify-payment-packages.sh");
    });

    test("keeps public container builds independent from removed payment artifacts", () => {
        const dockerfile = readFileSync(resolve(root, "backend/Dockerfile"), "utf8");
        const packageJson = JSON.parse(readFileSync(resolve(root, "web/package.json"), "utf8")) as {
            scripts?: Record<string, string>;
        };

        expect(dockerfile).toContain("AS protocol-package-build");
        expect(dockerfile).not.toContain("payment-package");
        expect(dockerfile).not.toContain("verify-payment-packages.sh");
        expect(dockerfile).not.toContain("migrate-schema");
        expect(dockerfile).not.toContain("migrate-sqlite-postgres");
        expect(packageJson.scripts?.test).toContain("scripts/run-test-suite.mjs");
        const testRunner = readFileSync(resolve(root, "web/scripts/run-test-suite.mjs"), "utf8");
        expect(testRunner).toContain('source.includes("globalThis")');
        expect(testRunner).toContain("for (const file of isolated) run([file])");
    });

    test("runs isolated files one per invocation with bounded concurrency and stops scheduling after failure", async () => {
        const seen: string[] = [];
        let active = 0;
        let maxActive = 0;
        const okCode = await runIsolatedPool(["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts"], 2, async (file) => {
            active++;
            maxActive = Math.max(maxActive, active);
            seen.push(file);
            await new Promise((r) => setTimeout(r, 5));
            active--;
            return 0;
        });
        expect(okCode).toBe(0);
        expect(seen.sort()).toEqual(["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts"]);
        expect(maxActive).toBeLessThanOrEqual(2);

        const afterFail: string[] = [];
        const failCode = await runIsolatedPool(["1.test.ts", "2.test.ts", "3.test.ts"], 1, async (file) => {
            afterFail.push(file);
            return file === "1.test.ts" ? 7 : 0;
        });
        expect(failCode).toBe(7);
        expect(afterFail).toEqual(["1.test.ts"]);

        const sample = Array.from({ length: 17 }, (_, index) => `file-${index}.test.ts`);
        expect(selectShard(sample, "")).toEqual(sample);
        const combined = [1, 2, 3, 4].flatMap((index) => selectShard(sample, `${index}/4`));
        expect(combined.length).toBe(sample.length);
        expect([...combined].sort()).toEqual([...sample].sort());
        expect(() => selectShard(sample, "0/4")).toThrow();
        expect(() => selectShard(sample, "5/4")).toThrow();
        expect(() => selectShard(sample, "bad")).toThrow();
    });

    test("keeps published deployment aligned with binaries present in public source", () => {
        for (const name of ["docker-compose.server.yml", "docker-compose.deploy.yml"]) {
            expect(existsSync(resolve(root, name))).toBe(false);
        }

        for (const name of ["docker-compose.yml", "docker-compose.local.yml", "docker-compose.dev.yml"]) {
            const compose = readFileSync(resolve(root, name), "utf8");
            expect(compose).toContain("CANVAS_DATABASE_DRIVER");
            expect(compose).not.toMatch(/postgres|REDIS_URL/i);
        }
    });
});
