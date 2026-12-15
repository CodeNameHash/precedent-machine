const {createLocalQuestionHandler}=require('../../../storylines/lib/server/local-combined-question');
export const config={api:{bodyParser:{sizeLimit:'4kb'}}};
export default createLocalQuestionHandler();
