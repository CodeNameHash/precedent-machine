import route from '../../../lib/server/ordinary-narrative-route.js';

export const config = { api: { bodyParser: { sizeLimit: '128kb' } } };

export default route.createOrdinaryNarrativeHandler();
