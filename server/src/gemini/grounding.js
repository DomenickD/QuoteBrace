// Extracts price candidates from a Gemini Google-Search-grounded response.
// The rule enforced here: a candidate is only allowed to carry a price if a
// grounding chunk (an actual search result) backs the sentence that stated
// it. If the model mentions a price with no resolvable citation, the price
// field is omitted entirely (not hidden in the UI - structurally absent),
// and the candidate is flagged hasSourceLink:false. Every candidate, cited
// or not, starts at status "needs_confirmation" - only an explicit owner
// action can mark a price "confirmed".

const PRICE_PATTERN = /\$\s?\d+(?:,\d{3})*(?:\.\d{1,2})?/;

function parsePrice(text) {
  const match = text.match(PRICE_PATTERN);
  if (!match) return null;
  const numeric = Number(match[0].replace(/[\$,\s]/g, ''));
  return Number.isFinite(numeric) ? numeric : null;
}

function resolveChunk(groundingChunks, index) {
  const chunk = groundingChunks && groundingChunks[index];
  const web = chunk && chunk.web;
  if (!web || !web.uri) return null;
  return { sourceUrl: web.uri, sourceTitle: web.title || web.uri };
}

function extractPriceCandidates(text, groundingMetadata) {
  const supports = (groundingMetadata && groundingMetadata.groundingSupports) || [];
  const chunks = (groundingMetadata && groundingMetadata.groundingChunks) || [];

  if (supports.length === 0) {
    // No per-segment grounding at all - fall back to whole-text scan, but
    // since there's nothing to cite, every candidate is link-less.
    const price = parsePrice(text || '');
    if (price == null) return [];
    return [{
      productName: (text || '').slice(0, 120),
      unitPrice: undefined,
      hasSourceLink: false,
      sourceUrl: null,
      sourceTitle: null,
      status: 'needs_confirmation',
    }];
  }

  const candidates = [];
  for (const support of supports) {
    const segmentText = (support.segment && support.segment.text) || '';
    if (segmentText.split('$').length !== 2) continue;
    const price = parsePrice(segmentText);
    if (price == null) continue;

    const chunkIndices = support.groundingChunkIndices || [];
    let resolved = null;
    for (const idx of chunkIndices) {
      resolved = resolveChunk(chunks, idx);
      if (resolved) break;
    }

    const base = {
      productName: segmentText.trim().slice(0, 160),
      status: 'needs_confirmation',
    };

    if (resolved) {
      candidates.push({
        ...base,
        unitPrice: price,
        hasSourceLink: true,
        sourceUrl: resolved.sourceUrl,
        sourceTitle: resolved.sourceTitle,
      });
    } else {
      // Price mentioned, but no grounding chunk backs it - never attach it.
      candidates.push({
        ...base,
        unitPrice: undefined,
        hasSourceLink: false,
        sourceUrl: null,
        sourceTitle: null,
      });
    }
  }
  return candidates;
}

module.exports = { extractPriceCandidates, parsePrice };
