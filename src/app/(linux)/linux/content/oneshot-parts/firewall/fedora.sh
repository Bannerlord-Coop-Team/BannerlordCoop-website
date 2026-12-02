# ---- 6. firewall ---------------------------------------------------------------
FW_DONE=0
if have firewall-cmd && as_root firewall-cmd --state >/dev/null 2>&1; then
  say "Firewall: firewalld is running - allowing UDP 4200"
  as_root firewall-cmd --permanent --add-port=4200/udp && as_root firewall-cmd --reload && FW_DONE=1
fi
[ "$FW_DONE" = 1 ] || note "No active firewalld found: nothing to open here (check your router or cloud firewall)."

