"""Writes the made up sample workbook: python make_workbook.py <file.xlsx>. Same layout as the Stock Excel, no real data."""
import sys

import openpyxl

TAIL = ["Free after arrival", "Pcs/sqm", "sqm", "Pcs/Box", "box/pallet", "รับ", "คืน"]


def sheets():
    """Sheet name -> rows, the heading first. A new copy each time, so a test can change it."""
    return {
        "AURORA (S)": [
            ["รหัส", "AURORA (0000)", "ขนาด", "IR00001_ลูกค้าตัวอย่าง", "spare", "ยอดรวมจอง", "STOCK โกดัง ก", "โกดัง ข",
             "โกดัง ก (ชั้น 2)", "Stock ปัจจุบัน", "ORDER_1", *TAIL],
            ["AU-100", "STONE GREY #A12", "60x120", 5, None, 5, 40, 10, 2, 47, None, 47, 1.39, 33.8, 2, None, "GR-1 = 60", None],
            ["AU-100", "STONE GREY #B07", "60 X 120", None, None, 0, 8, None, None, 8, None, 8, 1.388889, 5.8, 2, None, None, None],
            [None, "MOSAIC NO CODE", "30x30", None, None, 0, None, 12.5, None, 12.5, None, 12.5, 11.11, 1.1, None, None, None, None],
            [200, "STONE WHITE", "60×60", None, 3, 3, None, None, None, -3, None, -3, None, None, None, None, None, None],
            ["AU-300", "STONE BLACK", "60x60", None, None, 0, -4, None, None, -4, None, -4, 2.78, -1.4, 4, None, None, None],
            [None, None, None, 5, 3, 8, 44, 22.5, 2, 60.5, None, 60.5, None, None, None, None, None, None],
            [None, "หมายเหตุ ตัวอย่างเท่านั้น", *[None] * 16],
        ],
        "LUMEN": [
            [None, None, "LUMEN (0000)", "size", "ยอดรวมจอง", "โกดัง ข", None, "Stok ปัจจุบัน", None, "Free after arrival",
             None, "ตร.ม", "Pcs/box", "box/pallet", "จ่าย"],
            [None, "0000LM1", "PEARL", "20*20", 0, 100, 7, 107, None, 107, 25, 4.3, None, None, None],
            [None, "LM2", "PEARL MATT", "20*20", 0, None, None, 0, None, 0, 25, 0, 50, None, None],
            [None, None, "PEARL TRIM #C1", "5*20", 0, 3, None, 3, None, 3, 100, 0, None, None, None],
            [None, None, "PEARL TRIM #C2", "5*20", 0, 4, None, 4, None, 4, 100, 0, None, None, None],
        ],
        "ร้านตัวอย่าง": [
            [None, "ร้านตัวอย่าง", "ขนาด", None, "ยอดรวมจอง", "โกดัง ก", "Stock ปัจจุบัน", *TAIL],
            ["SH-9", "SHOP TILE", "10x10", None, 0, 6, 6, 6, 100, 0.1, 100, None, None, None],
        ],
    }


def write(path, content=None):
    book = openpyxl.Workbook()
    book.remove(book.active)
    for name, rows in (content or sheets()).items():
        ws = book.create_sheet(name)
        for row in rows:
            ws.append(row)
    book.save(path)


if __name__ == "__main__":
    write(sys.argv[1])
