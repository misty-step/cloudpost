import io
import unittest
from datetime import datetime
from decimal import Decimal

import openpyxl

if __package__:
    from . import meter_writer as m
else:
    import meter_writer as m

LINK = "https://data.example.gov/monthly-water.xlsx"


def example(volume=100, heading="Water Delivered (1,000 gallons)"):
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.append(["Annual record"])
    sheet.append(["Reading Type", heading, "Reading Date", "Meter Number", "Service Location"])
    for month in range(1, 13):
        sheet.append(["Regular Meter Reading", volume, datetime(2024, month, 3), "1001", "100 Cedar Rd"])
    stream = io.BytesIO()
    book.save(stream)
    return stream.getvalue()


class ProgramTest(unittest.TestCase):
    def test_reorder_compile_check_and_replay(self):
        data=example()
        p,t,rows,n,_=m.generate(data,LINK,[])
        self.assertEqual(t["mode"],"generated")
        self.assertEqual(t["negative"],5)
        m.crosscheck(data,n,rows)
        self.assertEqual(m.delivery(rows,"100 CEDAR RD",2024)[0],1200000)
        self.assertEqual(m.generate(data,LINK,[p])[1]["mode"],"replayed")
        forged=p|{"steps":[["scale","gallons",1,1000000]]}
        self.assertEqual(m.generate(data,LINK,[forged])[1]["mode"],"generated")
        with self.assertRaises(ValueError):
            m.crosscheck(example(95),n,rows)
        with self.assertRaises(ValueError):
            m.generate(example(heading="Water volume"),LINK,[p])

    def test_cadence_and_adjustments(self):
        _,_,rows,_,_=m.generate(example(),LINK,[])
        for incomplete in [rows[1:], rows+[rows[1]], rows+[rows[0]|{"event":"LEAK CHECK"}],
                           rows[:-1]+[rows[-1]|{"meter":"2000"}]]:
            with self.assertRaises(ValueError):
                m.delivery(incomplete,"100 CEDAR RD",2024)
        self.assertIsNone(m.delivery(rows,"101 OTHER DR",2024))
        changed=rows[:-1]+[rows[-1]|{"meter":"2000"}]
        for action in ("METER INSTALLATION","METER REMOVAL"):
            changed.append(rows[-1]|{"event":action,"gallons":Decimal(0)})
        self.assertEqual(m.delivery(changed,"100 CEDAR RD",2024)[0],1200000)

    def test_only_public_water_spreadsheets(self):
        self.assertTrue(m.workbook_link(LINK))
        for url in ("https://invalid.local/water.xlsx", "https://example.gov.fake.com/water.xlsx",
                    "http://data.example.gov/water.xlsx","https://example.gov:8000/meter.xlsx",
                    "https://user@data.example.gov/billing.xlsx", "https://data.example.gov/water.xlsm"):
            self.assertFalse(m.workbook_link(url))
