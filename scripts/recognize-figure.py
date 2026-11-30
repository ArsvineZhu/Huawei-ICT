#!/usr/bin/env python3
"""Recognize an embedded image and preserve its original PDF page coordinates."""

import argparse
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path
from subprocess import check_output, run
from tempfile import TemporaryDirectory
from xml.etree import ElementTree

from PIL import Image
from rapidocr_onnxruntime import RapidOCR


YONYOU_INQUIRY = "8356aadcdf4c712d788d8fd3f93dde339554d9ddce8bd53e959001e7461ff2ed"


def page_region(figure, page):
    x = int(figure.get("left"))
    y = int(figure.get("top"))
    width = int(figure.get("width"))
    height = int(figure.get("height"))
    page_width = int(page.get("width"))
    page_height = int(page.get("height"))
    return [x / page_width, y / page_height, (x + width) / page_width, (y + height) / page_height]


def line_record(detection, image_width, image_height, figure_region):
    quad, text, confidence = detection
    box = [[int(x), int(y)] for x, y in quad]
    left, top, right, bottom = figure_region
    xs = [min(max(x, 0), image_width) for x, _ in box]
    ys = [min(max(y, 0), image_height) for _, y in box]
    return {
        "text": text,
        "confidence": round(float(confidence), 6),
        "imageQuad": box,
        "pageRegion": [
            round(left + (right - left) * min(xs) / image_width, 8),
            round(top + (bottom - top) * min(ys) / image_height, 8),
            round(left + (right - left) * max(xs) / image_width, 8),
            round(top + (bottom - top) * max(ys) / image_height, 8),
        ],
    }


def recognize(pdf, physical_page):
    page = str(physical_page)
    info = check_output(["pdfinfo", str(pdf)], text=True)
    pages = next(int(line.split(":", 1)[1]) for line in info.splitlines() if line.startswith("Pages:"))
    if not 1 <= physical_page <= pages:
        raise ValueError("Physical page is outside the PDF")
    pairs = ["-f", page, "-l", page]
    with TemporaryDirectory(prefix="mingzheng-ocr-") as name:
        temporary = Path(name)
        xml = check_output(["pdftohtml", "-xml", "-zoom", "3", *pairs, "-stdout", str(pdf), str(temporary / "layout")])
        layout = ElementTree.fromstring(xml).find("page")
        figures = layout.findall("image") if layout is not None else []
        if len(figures) != 1:
            raise ValueError("The selected physical page must contain one unambiguous embedded image")
        region = page_region(figures[0], layout)
        listing = check_output(["pdfimages", *pairs, "-list", str(pdf)], text=True).splitlines()[2:]
        images = [line.split() for line in listing if line.strip()]
        if len(images) != 1 or images[0][2] != "image":
            raise ValueError("Could not identify a single original image object")

        prefix = temporary / "original"
        run(["pdfimages", *pairs, "-all", str(pdf), str(prefix)], check=True)
        [image_file] = list(temporary.glob("original-*"))
        with Image.open(image_file) as image:
            width, height = image.size
        engine = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)
        detections, _ = engine(str(image_file))
        if not detections:
            raise ValueError("The OCR engine returned no text")
        labels = [line_record(row, width, height, region) for row in detections]
        recognition = {
            "engine": "RapidOCR ONNX Runtime (CPU)",
            "engineVersion": version("rapidocr-onnxruntime"),
            "onnxRuntimeVersion": version("onnxruntime"),
            "model": "PP-OCRv4 (bundled Chinese detection and recognition)",
            "threads": 1,
            "imageSha256": sha256(image_file.read_bytes()).hexdigest(),
            "imageObject": int(images[0][10]),
            "imageWidth": width,
            "imageHeight": height,
            "pageRegion": [round(value, 8) for value in region],
            "labels": labels,
        }

    source_digest = sha256(pdf.read_bytes()).hexdigest()
    evidence = []
    if source_digest == YONYOU_INQUIRY and physical_page == 10:
        indexes = [i for i, label in enumerate(labels) if "750.4" in label["text"]]
        if not indexes:
            raise ValueError("The reviewed 750.4 figure value was not found by OCR")
        evidence.append({
            "id": "y-market-forecast-ocr",
            "caseId": "yonyou-2023",
            "documentId": "yonyou-inquiry-2023",
            "page": 10,
            "printedPage": "10",
            "section": "图像 OCR · 中国数字化转型支出预测",
            "quote": labels[indexes[0]]["text"],
            "region": recognition["pageRegion"],
            "granularity": "region",
            "locator": "/evidence/0",
            "attributes": {
                "format": "figure-ocr",
                "engine": recognition["engine"],
                "engineVersion": recognition["engineVersion"],
                "imageObject": recognition["imageObject"],
                "imageSha256": recognition["imageSha256"],
                "recognizedLabelIndexes": indexes,
                "reviewedMeasure": "中国数字化转型市场支出预测",
                "reviewedValue": "750.4",
                "reviewedYear": 2027,
                "reviewedUnit": "十亿美元",
            },
        })
    return {"pageCount": pages, "physicalPage": physical_page, "sourceSha256": source_digest, "recognition": recognition, "evidence": evidence}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("page", type=int)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    encoded = json.dumps(recognize(args.pdf.resolve(), args.page), ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(encoded, encoding="utf-8")
    else:
        print(encoded, end="")


if __name__ == "__main__":
    main()
