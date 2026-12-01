// Pure date-scoped access check. A scheduled freeze never blocks earlier dates.
export function membershipFrozenOn(user,date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())) {
  if(!user || !date)return false;
  if((user.membershipFreezes || []).some(f=>f.startedAt<=date && date<f.endsAtExclusive))return true;
  return Boolean(user.isMembershipFrozen && (!user.membershipFreezeStartedAt || user.membershipFreezeStartedAt<=date)
    && (!user.membershipFrozenUntil || user.membershipFrozenUntil>=date));
}
