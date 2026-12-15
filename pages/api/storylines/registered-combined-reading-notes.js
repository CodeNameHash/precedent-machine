const {createRegisteredCombinedReadingNotesHandler}=require('../../../storylines/lib/server/registered-combined-reading-api');
export default createRegisteredCombinedReadingNotesHandler();
export const config={api:{bodyParser:{sizeLimit:'128kb'}}};
