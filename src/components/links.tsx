// Links inside a bounty panel. Pages write absolute paths ("/app/3", "/curator"); these prefix them with
// the active panel ("/b/0x…/app/3"). Pass root to link outside any panel (the bounty list).
import { Link as RLink, NavLink as RNavLink, Navigate as RNavigate, useNavigate as rUseNavigate, type LinkProps, type NavLinkProps } from 'react-router-dom'
import { ACTIVE } from '../config'

export const inPanel = (to: string) => (to.startsWith('/') && ACTIVE.panel ? `/b/${ACTIVE.panel}${to === '/' ? '' : to}` : to)
const fix = (to: LinkProps['to'], root?: boolean) => (typeof to === 'string' && !root ? inPanel(to) : to)

export function Link({ to, root, ...rest }: LinkProps & { root?: boolean }) {
  return <RLink to={fix(to, root)} {...rest} />
}
export function NavLink({ to, root, ...rest }: NavLinkProps & { root?: boolean }) {
  return <RNavLink to={fix(to, root)} {...rest} />
}
export function Navigate({ to, ...rest }: Parameters<typeof RNavigate>[0]) {
  return <RNavigate to={fix(to)} {...rest} />
}
export function useNavigate() {
  const nav = rUseNavigate()
  return (to: string, opts?: { replace?: boolean }) => nav(inPanel(to), opts)
}
