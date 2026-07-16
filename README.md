# Ingredient Ledger — HTML/CSS/JS Edition

Static site (no build step, no backend server, no API key). Analysis and
storage are entirely local; the only network use is the OCR library and
its language data downloading from a CDN the first time you scan a photo
(see limitations below).

## How to run

Just double-click **index.html** — it opens in your browser and works
immediately, as long as you have an internet connection at least the first
time (to fetch the OCR library and camera permissions).

(If your browser blocks local file access or camera access for `file://`
pages, run a tiny local server instead: `python3 -m http.server` in this
folder, then visit http://localhost:8000 — camera access generally requires
either `localhost` or `https://`.)

## Files

- `index.html` — page structure, all tabs, and the camera/OCR modal
- `styles.css` — visual design
- `ingredient_db.js` — local knowledge base of ~45 common additives,
  preservatives, colors, sweeteners, and allergens
- `analyzer.js` — rule-based scoring and personalization logic
- `app.js` — UI wiring, tab navigation, camera capture, OCR, and
  browser local-storage persistence

## What it does

- **Scan** — use your phone's camera or laptop webcam to photograph the
  **product name**, the **ingredients panel**, and (optionally) the
  **nutrition facts panel**. Each photo is read with on-device OCR
  ([Tesseract.js](https://github.com/naptha/tesseract.js)) and the
  recognized text is shown to you for review/correction before it's used —
  OCR isn't perfect, especially on curved labels or small print.
  - The product name field is filled only by scanning (or by explicitly
    switching to manual typing via the "type manually" link) — the Report
    tab shows whether the name and ingredients were verified against a
    photo or typed by hand, so you can tell at a glance whether someone
    just made up a name instead of scanning the real label.
  - No camera, or permission denied? You can upload an existing photo
    instead — the modal falls back to a file picker automatically.
- **Report** — health score, ingredient breakdown, allergens, personalized
  suitability by health condition/diet, healthier-alternative suggestions
- **Compare** — side-by-side of two scanned products
- **Assistant** — keyword-matching Q&A against the database and your
  selected product (e.g. "what does sodium benzoate do?", "is this safe
  for diabetics?")
- **History** — all past scans with average health score
- **Profile** — health conditions, diet, allergies

All data (profile + scan history) is saved in your browser's `localStorage`
— nothing is sent to any server, and it stays on this device/browser only
(clearing browser data will erase it). Photos themselves are never uploaded
anywhere; OCR runs entirely in your browser.

## Honest limitations

- **No barcode scanning or product database lookup** — that would need a
  paid/external product database. This app reads whatever is on the label
  in front of the camera, nothing more.
- **OCR needs an internet connection at least once** — Tesseract.js and its
  trained-language data load from a CDN. After the browser caches them,
  later scans mostly work offline, but this isn't guaranteed across all
  browsers.
- **Verification means "backed by a photo," not "guaranteed accurate."**
  Users can still edit the recognized text to fix OCR mistakes (necessary,
  since OCR does make mistakes) — the verified badge means a photo was
  used as the source, not that the text is pixel-perfect.
- **Nutrition-panel OCR is regex-based and imperfect** — it looks for
  common patterns like "Sugars 12g" or "Sodium 340mg" and fills the number
  fields it's confident about. Always double-check against the label.
- **Only recognizes ~45 ingredients** — anything not in `ingredient_db.js`
  shows up under "Not recognized" and won't affect the score. You can add
  more yourself by editing that file — each entry is a plain JS object,
  no build tools required.
- **The assistant is keyword-based, not conversational** — it can't handle
  arbitrary phrasing the way a real AI chatbot would.
