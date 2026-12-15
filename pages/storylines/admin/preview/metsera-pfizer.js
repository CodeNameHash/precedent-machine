export default function MetseraPfizerPreview(){return null;}
export async function getServerSideProps(context){
  const {servePage}=await import('../../../../storylines/lib/server/metsera-pfizer-preview');
  return servePage(context);
}
