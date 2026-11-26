"""Label and value normalisers. Each returns a canonical value or None when it cannot decide."""
import difflib
import re

import numpy as np
import pandas as pd

_MON = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}


def parse_month(s: str):
    """Any of the 10 date formats in train.csv -> 'YYYY-MM'."""
    s = str(s).strip()
    m = re.match(r"^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?$", s)
    if m:
        return f"{m[1]}-{int(m[2]):02d}"
    m = re.match(r"^(\d{1,2})[-/](\d{4})$", s)
    if m:
        return f"{m[2]}-{int(m[1]):02d}"
    m = re.match(r"^([A-Za-z]{3})[a-z]*[ \-/](\d{4})$", s)
    if m and m[1].lower() in _MON:
        return f"{m[2]}-{_MON[m[1].lower()]:02d}"
    return None


# Explicit alias table: abbreviations cannot be fuzzy-matched safely, so they are listed and reviewed.
REGION_ALIASES = {
    "north america": "North America", "n. america": "North America", "na": "North America", "n america": "North America",
    "europe": "Europe", "eu": "Europe",
    "asia pacific": "Asia Pacific", "asia-pacific": "Asia Pacific", "apac": "Asia Pacific",
    "india": "India",
    "latin america": "Latin America", "latin-america": "Latin America", "latam": "Latin America",
    "middle east & africa": "Middle East & Africa", "middle east and africa": "Middle East & Africa",
    "mea": "Middle East & Africa", "me&a": "Middle East & Africa",
}
CHANNEL_ALIASES = {
    "direct oem": "Direct OEM", "direct-oem": "Direct OEM", "oem direct": "Direct OEM",
    "tier-1 distributor": "Tier-1 Distributor", "tier 1 distributor": "Tier-1 Distributor",
    "t1 distributor": "Tier-1 Distributor",
    "aftermarket": "Aftermarket", "after-market": "Aftermarket", "after market": "Aftermarket",
    "export": "Export",
}


def _key(s: str) -> str:
    return re.sub(r"\s+", " ", str(s).strip().lower())


def norm_region(s):
    k = _key(s)
    return None if k == "" else REGION_ALIASES.get(k)


def norm_channel(s):
    k = _key(s)
    return None if k == "" else CHANNEL_ALIASES.get(k)


def norm_sku(s):
    s = str(s).strip().upper().replace("_", "-").replace(" ", "")
    m = re.match(r"^([A-Z]{3})-?(\d{1,3})$", s)
    return f"{m[1]}-{int(m[2]):03d}" if m else None


def to_number(series: pd.Series) -> pd.Series:
    """'1,060' -> 1060, '' / '-' -> NaN."""
    s = series.astype(str).str.strip().str.replace(",", "", regex=False)
    return pd.to_numeric(s.replace({"": np.nan, "-": np.nan, "nan": np.nan}), errors="coerce")


def build_customer_map(raw_names: pd.Series, similarity: float = 0.85) -> dict:
    """Data-driven canonicalisation of customer names.

    Names are reduced to a key (lowercase letters only, trailing 'Inc.' removed). Keys are visited from most
    to least frequent; each key joins the first existing canonical key it is similar to, otherwise it starts
    a new group. A group's display name is its most frequent raw spelling.
    """
    def key(n):
        n = re.sub(r"\s+inc\.?$", "", str(n).strip(), flags=re.I)
        return re.sub(r"[^a-z]", "", n.lower())

    counts = raw_names.value_counts()
    key_counts = counts.groupby(counts.index.map(key)).sum().sort_values(ascending=False)
    canon_of = {}
    canon_keys = []
    for k in key_counts.index:
        if not k:
            continue
        match = difflib.get_close_matches(k, canon_keys, n=1, cutoff=similarity)
        canon_of[k] = match[0] if match else k
        if not match:
            canon_keys.append(k)
    display = {}
    for ck in canon_keys:
        members = [n for n in counts.index if canon_of.get(key(n)) == ck]
        best = max(members, key=lambda n: (counts[n], -len(n)))
        display[ck] = re.sub(r"\s+", " ", best.strip())
    return {n: display[canon_of[key(n)]] for n in counts.index if key(n) in canon_of}
