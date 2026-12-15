export async function getServerSideProps(context) {
  return require('../../../../lib/research/storyline-global').redirectBookmark(context, 'company');
}
export default function Bookmark() { return null; }

Bookmark.noLayout = true;
