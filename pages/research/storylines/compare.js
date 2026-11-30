export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').redirectBookmark(context, 'compare');
}
export default function Bookmark() { return null; }

Bookmark.noLayout = true;
