"""Generate reproducible WPS installer packages from the reviewed installer sources."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo

here = Path(__file__).resolve().parent
output = here.parents[1] / "apps/admin/public/wps-live"
for platform, names in {"Mac": ["Mac.command"], "Windows": ["Windows.cmd", "Windows.ps1"]}.items():
    with ZipFile(output / f"GuanChaoLive-{platform}.zip", "w") as package:
        for name in names:
            content = (here / name).read_text(encoding="utf-8-sig")
            if platform == "Windows":
                content = content.replace("\n", "\r\n")
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = (0o100755 if name.endswith(".command") else 0o100644) << 16
            package.writestr(entry, content.encode("utf-8-sig" if name.endswith(".ps1") else "utf-8"))
