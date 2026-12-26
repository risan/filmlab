"""Read ARRI's tone-map curve: figure 2 on page 10 of the white paper "ALEXA Color Processing" (03/2011).

Usage: python digitize_arri.py <ALEXA-Color-Processing-White-Paper.pdf> <output.json>   (needs pymupdf)
"""

import json
import sys

import numpy as np
import pymupdf

# Pixels of 0 and 100 % on both axes.
LEFT, RIGHT = 100, 461
BOTTOM, TOP = 403, 42
INSIDE = slice(30, 415)


def main():
    pdf = pymupdf.open(sys.argv[1])
    graph = next(image for image in pdf[9].get_images() if image[2:4] == (504, 504))
    picture = pymupdf.Pixmap(pymupdf.csGRAY, pymupdf.Pixmap(pdf, graph[0]))
    ink = 255.0 - np.frombuffer(picture.samples, np.uint8).reshape(picture.height, picture.stride)[INSIDE]
    # The line starts and ends at the marks of 0 and 100 %.
    columns = np.arange(LEFT + 1, RIGHT)
    rows = INSIDE.start + (ink[:, columns] * np.arange(len(ink))[:, None]).sum(0) / ink[:, columns].sum(0)
    video = np.concatenate([[0], (BOTTOM - rows) / (BOTTOM - TOP), [1]])
    # The line is a staircase of pixels. This is as wide as its longest step in the middle.
    video[4:-4] = np.convolve(video, np.ones(9) / 9, "valid")
    video = np.maximum.accumulate(video)

    with open(sys.argv[2], "w") as file:
        json.dump({
            "source": "ARRI white paper ALEXA Color Processing, 03/2011, figure 2",
            "log_c": np.linspace(0, 1, len(video)).round(4).tolist(),
            "video": video.round(4).tolist(),
        }, file)


if __name__ == "__main__":
    main()
