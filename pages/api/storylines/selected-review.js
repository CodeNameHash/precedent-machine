import route from '../../../storylines/lib/server/ordinary-selected-review-route.js';

export const config = { api: { bodyParser: { sizeLimit: '128kb' } } };

export default route.createOrdinarySelectedReviewHandler();
