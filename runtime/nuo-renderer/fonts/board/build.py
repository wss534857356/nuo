"""Build the static Nuo Board SemiBold font from verified upstream files."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

import fontTools
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).resolve().parent
CACHE = HERE.parents[2] / "build" / "board-font"
REVISION = "a85815a42757630ce188fdad368c2dfc444d4773"
SOURCE = f"https://raw.githubusercontent.com/google/fonts/{REVISION}/ofl/notosanssc/"


def fetch(name, url, digest):
    path = CACHE / name
    if path.is_file():
        data = path.read_bytes()
    else:
        with urlopen(url, timeout=90) as response:
            data = response.read()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected SHA-256 for {url} (cache path {path})")
    if not path.exists():
        path.write_bytes(data)
    return data


def hanzi(archive):
    # Use Unicode's actual character sets, including supplementary-plane
    # proper names. Avoid assumptions about frequency based on codepoint order.
    with ZipFile(BytesIO(archive)) as z:
        rows = z.read("Unihan_OtherMappings.txt").decode("utf-8").splitlines()
    wanted = set()
    for row in rows:
        if row.startswith("U+"):
            code, key, _ = row.split("\t")
            if key in {"kTGH", "kGB0", "kGB1", "kBigFive"}:
                wanted.add(int(code[2:], 16))
    return wanted


def build():
    if fontTools.__version__ != "4.69.1":
        raise RuntimeError("Use fonttools==4.69.1 to reproduce the checked-in binary")
    CACHE.mkdir(parents=True, exist_ok=True)
    variable = fetch("variable.ttf", SOURCE + "NotoSansSC%5Bwght%5D.ttf",
                     "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da")
    license_text = fetch("OFL.txt", SOURCE + "OFL.txt",
                         "1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9")
    archive = fetch("Unihan.zip", "https://www.unicode.org/Public/17.0.0/ucd/Unihan.zip",
                    "f7a48b2b545acfaa77b2d607ae28747404ce02baefee16396c5d2d7a8ef34b5e")
    font = TTFont(BytesIO(variable), recalcTimestamp=False)
    wanted = hanzi(archive)
    available = set(font.getBestCmap())
    if len(wanted) != 16207 or wanted - available:
        raise ValueError("Missing expected Han characters")
    wanted.update(cp for cp in available if cp < 0x3400 or 0xF900 <= cp <= 0x1FFFF)

    opts = subset.Options()
    opts.notdef_outline = True
    opts.hinting = False
    opts.name_IDs = [0, 5, 7, 8, 9, 10, 11]
    opts.layout_features = ["kern"]
    opts.drop_tables += ["vhea", "vmtx", "STAT"]
    sub = subset.Subsetter(options=opts)
    sub.populate(unicodes=wanted)
    sub.subset(font)
    instantiateVariableFont(font, {"wght": 600}, inplace=True, static=True)
    names = {
        1: "Nuo Board SemiBold", 2: "Regular",
        3: "2.004;NuoBoard-SemiBold;" + REVISION[:12],
        4: "Nuo Board SemiBold", 6: "NuoBoard-SemiBold",
        13: license_text.decode("utf-8"), 14: "https://openfontlicense.org/",
        16: "Nuo Board", 17: "SemiBold",
    }
    for key, value in names.items():
        font["name"].setName(value, key, 3, 1, 0x0409)
    output = BytesIO()
    font.save(output)
    data = output.getvalue()
    check = TTFont(BytesIO(data))
    if ({"fvar", "gvar"} & set(check.keys()) or check["OS/2"].usWeightClass != 600
            or check["glyf"][".notdef"].numberOfContours == 0 or wanted - set(check.getBestCmap())):
        raise ValueError("Invalid static font or missing coverage")
    (HERE / "Board.ttf").write_bytes(data)
    (HERE / "OFL.txt").write_bytes(license_text.replace(b" \n", b"\n"))
    print(len(check.getBestCmap()), "codepoints,", len(data), "bytes, SHA-256", sha256(data).hexdigest())


if __name__ == "__main__":
    build()
