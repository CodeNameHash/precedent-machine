export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').redirectBookmark(context, 'explore');
}
export default function Bookmark() { return null; }

Bookmark.noLayout = true;
