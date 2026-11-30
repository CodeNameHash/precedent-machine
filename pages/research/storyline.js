export async function getServerSideProps(context){
  return require('../../lib/research/registered-process-section').redirectStory(context);
}
export default function StorylineBookmark(){return null;}

StorylineBookmark.noLayout = true;
