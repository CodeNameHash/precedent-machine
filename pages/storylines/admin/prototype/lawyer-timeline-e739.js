export default function SavedLawyerReading(){return null;}
export async function getServerSideProps(context){
  const {page}=await import('../../../../storylines/lib/server/lawyer-reading-e739-archive');
  return page(context);
}
