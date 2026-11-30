export async function getServerSideProps(context){
  return require('../../lib/research/registered-process-section').redirectStory(context,'search');
}
export default function StorylineSearchBookmark(){return null;}

StorylineSearchBookmark.noLayout = true;
