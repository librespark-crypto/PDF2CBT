# pdf2cbt v2.6.0 Compatibility Schema Reference

Inspected from reference repository: `https://github.com/TheMoonVyy/pdf2cbt` (v2.6.0).

## 1. ZIP Archive Structure (Flat Root)

Every exported `.zip` contains files directly at archive root (no nested folder wrapper):

### Mode A: Pre-Generated Question Images (Recommended for Mobile)
- `data.json` — canonical test definition (and optional `testAnswerKey`).
- `<section>__--__<questionNumber>__--__<imageIndex>.png`
  - Separator constant: `SEPARATOR = "__--__"`
  - `imageIndex` is 1-indexed (`1`, `2`, ..., `pdfData.length`)
  - Example: `Physics Section 1__--__1__--__1.png`
  - Multi-part crops (e.g., diagram continuation or separately cropped options) are stored as sequential indices `2`, `3`, ... matching the exact length of `pdfCropperData[subject][section][question].pdfData`.

### Mode B: Source PDF Mode
- `data.json` — canonical test definition with `testConfig.pdfFileHash` (SHA-256 hex of `questions.pdf`).
- `questions.pdf` — original source PDF bytes; question images are lazily rendered from `pdfData` rectangles.

## 2. `data.json` Canonical JSON Schema

```json
{
  "appVersion": "2.6.0",
  "generatedBy": "pdfCropperPage | answerKeyPage",
  "testConfig": {
    "pdfFileHash": "<64-char sha-256 hex or empty string>",
    "zipOriginalUrl": "",
    "zipConvertedUrl": "",
    "zipUrl": "",
    "additionalData": {
      "Physics": {
        "sections": {
          "Physics Section 1": {
            "optionalQuestions": 0,
            "instructions": { "type": "mcq/general" }
          }
        }
      }
    }
  },
  "pdfCropperData": {
    "Physics": {
      "Physics Section 1": {
        "1": {
          "que": 1,
          "type": "mcq",
          "marks": { "cm": 4, "pm": 0, "im": -1 },
          "pdfData": [
            { "page": 1, "x1": 48, "y1": 120, "x2": 548, "y2": 310 }
          ],
          "answerOptions": "4",
          "answerOptionsCounterType": { "primary": "upper-latin" }
        }
      }
    }
  },
  "testAnswerKey": {
    "Physics": {
      "Physics Section 1": {
        "1": {
          "type": "mcq",
          "answerOptions": "4",
          "correctAnswer": 2
        }
      }
    }
  }
}
```

## 3. Question Types & `correctAnswer` Encoding

| Type | `type` value | `answerOptions` | `correctAnswer` encoding |
| --- | --- | --- | --- |
| Single Choice | `"mcq"` | `"4"` | 1-based integer (`1`=A, `2`=B, `3`=C, `4`=D), `number[]` for OR keys, `"BONUS"`, `"DROPPED"`, or `null` |
| Multiple Select | `"msq"` | `"4"` | 1-based integer array sorted ascending (e.g. `[1, 3]` for A, C), `"BONUS"`, `"DROPPED"`, or `null` |
| Numerical Answer | `"nat"` | omitted | String containing numeric value, comma-separated OR options, and `TO` ranges (e.g. `"9.81"`, `"1.5 TO 1.7"`, `"4, 5"`), `"BONUS"`, `"DROPPED"`, or `null` |
| Matrix Match | `"msm"` | `"4x4"` | Object mapping 1-based row number strings to sorted column arrays (e.g. `{"1": [1, 3], "2": [2]}`), `"BONUS"`, `"DROPPED"`, or `null` |

## 4. Scoring Rules (`utilGetQuestionResult.ts` parity)

- `DROPPED`: awards `marks.max || marks.cm` to all candidates regardless of attempt.
- `BONUS`: awards `marks.max || marks.cm` to candidates who answered (`answered` or `markedAnswered`).
- `mcq`: exact match (or included in array of valid keys) -> `cm`; wrong -> `im`.
- `msq`: if selected options equal correct set -> `cm` (`correct`); if non-empty strict subset -> `pm * selected.length` (`partial`); if any incorrect option chosen -> `im` (`incorrect`).
- `nat`: parses float and matches comma-separated exact values or `lower TO upper` inclusive ranges -> `cm`; otherwise `im`.
- `msm`: evaluated per attempted row; exact row match adds `cm`, wrong row adds `im`.

## 5. Studio Internal Metadata Isolation

App-specific metadata (project title, duration in minutes, verification statuses, `detectedAnswer`, manual-edit locks, optional user-authored `difficulty`, `topic`, and `explanation`) is persisted exclusively in browser IndexedDB and never injected as incompatible properties into exported `data.json`.
