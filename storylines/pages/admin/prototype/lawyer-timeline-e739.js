export default function SavedLawyerReading(){return null;}
export async function getServerSideProps(context){
  const {page}=await import('../../../lib/server/lawyer-reading-e739-archive');
  return page(context);
}
