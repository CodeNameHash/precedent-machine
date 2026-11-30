export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'home');
}
export default function Storylines() { return null; }

Storylines.noLayout = true;
