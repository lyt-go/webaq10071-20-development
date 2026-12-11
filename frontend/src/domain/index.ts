import * as timeline from './timeline'
import * as dns from './dns'
import * as tcp from './tcp'
import * as ssl from './ssl'
import * as ttfb from './ttfb'
import * as fcp from './fcp'
import * as lcp from './lcp'
import * as candidate from './candidate'
import * as review from './review'
import * as fid from './fid'
import * as tti from './tti'
import * as slow from './slow'
import * as priority from './priority'
import * as block from './block'
import * as render from './render'
import * as gc from './gc'
import * as event from './event'
import * as summary from './summary'
import * as threshold from './threshold'
import * as exportModule from './export'

const DOMAINS = {
  timeline,
  dns,
  tcp,
  ssl,
  ttfb,
  fcp,
  lcp,
  candidate,
  review,
  fid,
  tti,
  slow,
  priority,
  block,
  render,
  gc,
  event,
  summary,
  threshold,
  export: exportModule,
}

export function domainFor(key: string) {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
