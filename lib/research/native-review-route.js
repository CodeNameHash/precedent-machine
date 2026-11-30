const seedIds = new Set(['d11', 'd42', 'd52', 'd87', 'd130', 'd1025', 'd1045']);

function hasNativeReview(id) {
  return seedIds.has(id);
}

function nativeReviewResource(id, part) {
  return '/api/research/review/' + encodeURIComponent(id) + '?part=' + part;
}

module.exports = { hasNativeReview, nativeReviewResource };
