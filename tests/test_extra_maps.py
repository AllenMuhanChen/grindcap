import json

from grindcap.mapname import load_maps, snap_name


def test_forgotten_hollow_maps_added_to_download(tmp_path):
    (tmp_path / "maps.json").write_text(json.dumps([{"streetName": "Victoria Road", "name": "Henesys"}]))
    maps = load_maps(tmp_path)
    assert {"streetName": "Deep Passage", "name": "Perilous Descent III"} in maps
    assert snap_name("Deep Passage", "Perilous Descent lll", maps) == ("Deep Passage", "Perilous Descent III")


def test_downloaded_map_wins_over_extra(tmp_path):
    (tmp_path / "maps.json").write_text(json.dumps([{"streetName": "Forgotten Hollow", "name": "Perilous Descent III"}]))
    hits = [m for m in load_maps(tmp_path) if m["name"] == "Perilous Descent III"]
    assert hits == [{"streetName": "Forgotten Hollow", "name": "Perilous Descent III"}]


def test_nothing_downloaded_still_empty(tmp_path):
    assert load_maps(tmp_path) == []
