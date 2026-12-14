import unittest
from unittest.mock import patch
from shapely.geometry import Point, box

if __package__:
    from . import search_addresses as a
else:
    import search_addresses as a


class Addresses(unittest.TestCase):
    def test_only_unshared_interior_points_with_one_address(self):
        polygons = {"a": box(0, 0, 1, 1), "b": box(1, 0, 2, 1)}
        row = (Point(.5, .5), {"AM_STD_BASE_ADDRESS": " 500 Example St "})
        self.assertEqual(a.resolve(polygons, [row, row], {}), {"a": "500 EXAMPLE ST"})
        self.assertFalse(a.resolve(polygons, [row], {"a": {"streetAddress": "Other"}}))
        self.assertFalse(a.resolve(polygons, [row], {"b": {"streetAddress": "500 EXAMPLE ST"}}))
        self.assertFalse(a.resolve(polygons, [row, (Point(1.2, .5), row[1])], {}))
        self.assertFalse(a.resolve(polygons, [(Point(1, .5), row[1])], {}))
        self.assertFalse(a.resolve(polygons, [row, (row[0], {"AM_STD_BASE_ADDRESS": "501 Example St"})], {}))

    def test_no_partial_responses(self):
        with patch.object(a.requests, "get") as get:
            get.return_value.status_code = 200
            get.return_value.json.return_value = {"features": [], "exceededTransferLimit": True}
            with self.assertRaises(ValueError):
                a.points({"a": box(0, 0, 1, 1)})
