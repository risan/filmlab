"""Builds the small test photos in tests/fixtures: HEIC, WebP, a JPEG stored sideways and a tiny RAW file.

Usage: python tools/make_fixtures.py
Needs: numpy, pillow, pillow-heif
"""
import struct
from pathlib import Path

import numpy as np
import pillow_heif
from PIL import Image

OUT = Path(__file__).parent.parent / "tests" / "fixtures"
# Four flat areas, so a test can tell which way is up and check each colour.
QUADRANTS = [(200, 60, 50), (60, 170, 80), (50, 80, 200), (220, 220, 220)]


def quadrant_image(width, height):
    pixels = np.zeros((height, width, 3), np.uint8)
    pixels[: height // 2, : width // 2] = QUADRANTS[0]
    pixels[: height // 2, width // 2:] = QUADRANTS[1]
    pixels[height // 2:, : width // 2] = QUADRANTS[2]
    pixels[height // 2:, width // 2:] = QUADRANTS[3]

    return Image.fromarray(pixels)


def exif(orientation):
    data = Image.Exif()
    data[0x010F] = "Testmaker"
    data[0x0110] = "Test Phone"
    data[0x0112] = orientation
    data[0x0132] = "2026:01:02 03:04:05"

    return data


def rational(value):
    return struct.pack("<ii", round(value * 10000), 10000)


def make_dng(path, width=640, height=480):
    """Writes an uncompressed Bayer DNG whose camera colours are linear sRGB, with a gray to white ramp."""
    ramp = np.linspace(0.02, 1.0, width)[None, :].repeat(height, 0)
    ramp[height // 2:] = 0.18
    raw = (ramp * 65535).astype("<u2").tobytes()
    xyz_to_srgb = [3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.2040, 1.0570]
    entries = {
        254: (4, [0]), 256: (4, [width]), 257: (4, [height]), 258: (3, [16]), 259: (3, [1]), 262: (3, [32803]),
        271: (2, b"Testmaker\0"), 272: (2, b"Test Phone\0"), 273: (4, [0]), 274: (3, [1]), 277: (3, [1]), 278: (4, [height]),
        279: (4, [len(raw)]), 33421: (3, [2, 2]), 33422: (1, bytes([0, 1, 1, 2])), 50706: (1, bytes([1, 4, 0, 0])),
        50708: (2, b"Test Phone\0"), 50714: (4, [0]), 50717: (4, [65535]), 50721: (10, b"".join(map(rational, xyz_to_srgb))),
        50728: (5, b"".join(rational(1.0) for _ in range(3))), 50778: (3, [21]),
    }
    sizes = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8}
    offset = 8 + 2 + len(entries) * 12 + 4
    head, extra = b"", b""
    strip = None

    for tag in sorted(entries):
        kind, value = entries[tag]
        data = value if isinstance(value, bytes) else b"".join(struct.pack({3: "<H", 4: "<I"}[kind], v) for v in value)
        count = len(data) // sizes[kind]

        if tag == 273:
            strip = len(head)

        if len(data) <= 4:
            field = data.ljust(4, b"\0")
        else:
            field = struct.pack("<I", offset + len(extra))
            extra += data + b"\0" * (len(data) % 2)

        head += struct.pack("<HHI", tag, kind, count) + field

    start = offset + len(extra)
    head = head[: strip + 8] + struct.pack("<I", start) + head[strip + 12:]
    path.write_bytes(b"II*\0" + struct.pack("<IH", 8, len(entries)) + head + b"\0\0\0\0" + extra + raw)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    image = quadrant_image(1600, 1200)
    pillow_heif.register_heif_opener()
    image.resize((800, 600)).save(OUT / "photo.heic", quality=80, exif=exif(1).tobytes())
    image.resize((800, 600)).save(OUT / "photo.webp", lossless=True)
    # Two pictures, where the main one is the second. Its numbers are Display P3 colours (primaries 12).
    collection = pillow_heif.from_pillow(Image.new("RGB", (320, 240), (128, 128, 128)))
    collection.add_from_pillow(image.resize((800, 600)))
    collection.save(OUT / "collection.heic", quality=90, primary_index=1, save_nclx_profile=True, color_primaries=12)
    # HDR numbers: Rec. 2020 colours (9) with the PQ curve (16).
    hdr = pillow_heif.from_pillow(image.resize((800, 600)))
    hdr.save(OUT / "hdr.heic", quality=90, save_nclx_profile=True, color_primaries=9, transfer_characteristics=16)
    # The main picture has no camera information, but its neighbour does.
    neighbour = pillow_heif.from_pillow(image.resize((320, 240)))
    neighbour.add_from_pillow(Image.new("RGB", (320, 240), (128, 128, 128)))
    neighbour[1].info["exif"] = exif(1).tobytes()
    neighbour.save(OUT / "neighbour.heic", quality=90, primary_index=0)
    # Stored sideways, as phones do: the viewer must turn it by 90 degrees.
    image.rotate(90, expand=True).save(OUT / "rotated.jpg", quality=92, exif=exif(6).tobytes())
    make_dng(OUT / "photo.dng")


if __name__ == "__main__":
    main()
