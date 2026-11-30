import {seedAccessStatus} from '../../../lib/research/seed-access';
import {selectedDeal,eligibleStory} from '../../../lib/research/native-story';
import {getSearchRuntime} from '../../../lib/research/storyline-search';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  const status = await seedAccessStatus(req);
  if (status !== 200) return res.status(status).json({error:'Owner access required.'});
  if (req.method !== 'GET') { res.setHeader('Allow','GET'); return res.status(405).end(); }
  const {selection_kind,registration_key,reading_revision,transaction_id,...input} = req.query;
  const selection = {selection_kind,registration_key,reading_revision,transaction_id};
  const deal = selectedDeal(selection);
  if (!deal || !await eligibleStory(deal)) return res.status(404).json({error:'Reading unavailable.'});
  try {
    return res.json(await getSearchRuntime(deal).search(selection,input));
  } catch (error) {
    const issues = {QUERY_INVALID:[400,'Check the search fields and try again.'],
      CURSOR_INVALID:[400,'Reload the page to restart the search.'], DETAIL_UNKNOWN:[404,'This result is unavailable.'],
      INDEX_CHANGED:[409,'The saved search version changed. Reload this page.'],
      RESPONSE_TOO_LARGE:[413,'Narrow the search to display the results.']};
    const [code,message] = Object.entries(issues).find(([key])=>error.message.endsWith(key))?.[1] || [503,'The saved search is unavailable.'];
    return res.status(code).json({error:message});
  }
}
