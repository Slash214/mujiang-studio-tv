"""Build the private API helper against the current checkout's pinned backend."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    backend = here.parents[1] / "backend"
    main = backend / "cmd" / "server" / "m13_copy_api.go"
    with tempfile.TemporaryDirectory() as temp:
        overlay = Path(temp) / "overlay.json"
        overlay.write_text(json.dumps({"Replace": {str(main): str(here / "copy-api.go")}}))
        subprocess.run(["go", "build", "-overlay", str(overlay), "-o",
                        str(Path(sys.argv[1]).resolve()), str(main)], cwd=backend, check=True)
