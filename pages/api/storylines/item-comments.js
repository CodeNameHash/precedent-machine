import route from '../../../storylines/lib/server/ordinary-item-comments-route.js';

export const config = { api: { bodyParser: { sizeLimit: '32kb' } } };

export default route.createOrdinaryItemCommentsHandler();
