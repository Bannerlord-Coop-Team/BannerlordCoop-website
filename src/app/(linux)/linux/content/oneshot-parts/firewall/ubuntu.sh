# ---- 6. firewall ---------------------------------------------------------------
FW_DONE=0
if have ufw && as_root ufw status 2>/dev/null | grep -q '^Status: active'; then
  say "Firewall: ufw is active - allowing UDP 4200"
  as_root ufw allow 4200/udp comment 'Bannerlord Co-op' && FW_DONE=1
elif have firewall-cmd && as_root firewall-cmd --state >/dev/null 2>&1; then
  say "Firewall: firewalld is running - allowing UDP 4200"
  as_root firewall-cmd --permanent --add-port=4200/udp && as_root firewall-cmd --reload && FW_DONE=1
fi
[ "$FW_DONE" = 1 ] || note "No active ufw/firewalld found: nothing to open here (check your cloud or router firewall)."

