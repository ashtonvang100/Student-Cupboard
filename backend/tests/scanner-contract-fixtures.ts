// Synthetic client payloads based on the documented JSON contract.
// scannerResult keys illustrate evidence that an adapter could preserve.
export function scannerContractFixtures(productId: number) {
  const observedAt = "2026-11-23T09:15:30.123-08:00";
  const barcode = {
    barcode: "0012345678905",
    evidence: [{ kind: "barcode", text: "0012345678905" }],
  };
  const label = {
    label: "Example Black Beans",
    packageSize: "15 oz",
    warnings: ["Only the front package is visible"],
  };

  return {
    valid: [
      {
        name: "catalog candidate with barcode evidence",
        input: {
          observedAt,
          candidateProductId: productId,
          identityConfidence: 0.97,
          scannerResult: barcode,
        },
        matchStatus: "matched",
      },
      {
        name: "catalog candidate with label evidence from the same capture",
        input: {
          observedAt,
          candidateProductId: productId,
          identityConfidence: 0.91,
          scannerResult: label,
        },
        matchStatus: "matched",
      },
      {
        name: "barcode evidence without a catalog candidate",
        input: { observedAt, scannerResult: barcode, identityConfidence: 0.98 },
        matchStatus: "unidentified",
      },
      {
        name: "label evidence without a catalog candidate",
        input: { observedAt, scannerResult: label },
        matchStatus: "unidentified",
      },
      {
        name: "low confidence catalog candidate from a later capture",
        input: {
          observedAt: "2026-11-23T17:15:32Z",
          candidateProductId: productId,
          identityConfidence: 0.64,
          scannerResult: { label: "Example … Beans", warnings: ["Blur"] },
        },
        matchStatus: "uncertain",
      },
      {
        name: "unidentified package with a capture warning",
        input: {
          observedAt,
          candidateProductId: null,
          identityConfidence: null,
          scannerResult: { warnings: ["Package label is obstructed"] },
        },
        matchStatus: "unidentified",
      },
    ],
    invalid: [
      { name: "missing capture time", input: { scannerResult: barcode } },
      { name: "missing evidence", input: { observedAt } },
      {
        name: "capture time without an offset",
        input: { observedAt: "2026-11-23T09:15:30", scannerResult: barcode },
      },
      {
        name: "non-object scanner result",
        input: { observedAt, scannerResult: [barcode, label] },
      },
      {
        name: "confidence encoded as text",
        input: {
          observedAt,
          scannerResult: barcode,
          identityConfidence: "0.97",
        },
      },
      {
        name: "unexpected field for a batch",
        input: { observedAt, detections: [barcode, label] },
      },
    ],
  };
}
