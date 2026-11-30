import Link from 'next/link';
import {useRouter} from 'next/router';
import {storyKeys,nativeDealHref} from '../../lib/research/native-deal-links';
import {useState} from 'react';
import navigation from '../../storylines/components/chrome/ProductNavigation.module.css';
import {ViewModeProvider, ViewModeToggle} from '../ViewModeContext';
import styles from './StorylineChrome.module.css';

const links=[['/research/storylines/deals','Deals'],['/research/storylines/companies','Companies'],['/research/storylines/explore','General search']];

export default function StorylineChrome({children,active}) {
  const [error,setError]=useState(false);
  const {query}=useRouter();
  const deal=typeof query.deal==='string'&&Object.hasOwn(storyKeys,query.deal)?query.deal:null;
  const legal=deal?nativeDealHref(deal,'legal-summary'):null;
  async function logout(){
    const response=await fetch('/api/auth/logout',{method:'POST'}).catch(()=>null);
    if(response?.ok) window.location.assign('/login');
    else setError(true);
  }
  return <ViewModeProvider><div className={styles.product}>
    <header className={styles.masthead}>
      <Link className={styles.brand} href="/research/seed" aria-label="Corpus. Paul, Weiss.">
        <span className={styles.logo}><span>Paul,</span><span>Weiss</span></span>
        <span className={styles.identity}>Corpus<small>Precedent intelligence</small></span>
      </Link>
      <nav aria-label="Sections" className={styles.sections}>
        <Link href="/research/seed">Index</Link><Link href="/research/compare">Compare</Link>
        <Link href="/research/storylines" aria-current="page">Sale Process</Link>
      </nav>
      <div className={styles.account}>{deal&&<details className={styles.dealLinks}>
        <summary>Deal links</summary>
        <nav aria-label="Selected deal">
          <Link href={'/research/seed?deal='+deal}>Deal record</Link>
          {legal&&<Link href={legal}>Agreement analysis</Link>}
          <Link href={'/research/agreement?deal='+deal}>Filed agreement</Link>
        </nav>
      </details>}<div className={styles.toggle}><ViewModeToggle/></div><span>Owner</span><b>O</b><button type="button" onClick={logout}>Sign out</button></div>
    </header>
    {error&&<p role="alert">Sign out failed. Please try again.</p>}
    <header className={navigation.header+' '+navigation.reading}>
      <Link href="/research/storylines/deals" className={navigation.brand}>Deal Storylines</Link>
      <nav aria-label="Product navigation">{links.map(([url,label])=><Link key={url} href={url} className={navigation.link}
        aria-current={active===url?'page':undefined}>{label}</Link>)}</nav>
    </header>
    {children}
  </div></ViewModeProvider>;
}
