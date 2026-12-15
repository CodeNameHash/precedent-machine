'use strict';
async function resolveDealsPage({ context, env, searchLoader, libraryLoader, completedLoader }) {
  const current=require('../server/current-private-readings').loadCurrentPrivateReadings({
    req:context.req,res:context.res,env});
  if(current){
    if(current.authenticationRequired)return {props:current};
    if(context.query?.saved!=='1')return {props:{...current,
      ...(completedLoader ? { completedCatalogue: await completedLoader() } : {})}};
  }
  if (env.VERCEL_ENV === 'preview' || env.NODE_ENV === 'development') {
    try {
      const result = await searchLoader({ req: context.req, res: context.res, env });
      if (result.notFound) return result;
      return { props: { savedCatalogue: result.props.initialCatalogue || null,
        authenticationRequired: result.props.authenticationRequired } };
    } catch { return { props: { savedCatalogue: null, catalogueUnavailable: true } }; }
  }
  try {
    const result = await libraryLoader();
    return { props: { release: { release_id: result.release.release_id, as_of: result.release.as_of },
      releaseStamp: result.releaseStamp, deals: result.deals, stats: result.stats } };
  } catch (error) { return { props: { error: error.message || String(error) } }; }
}
module.exports = { resolveDealsPage };
