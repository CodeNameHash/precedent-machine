import route from '../../../lib/server/ordinary-source-intake-route.js';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };

export default route.createOrdinarySourceIntakeHandler();
