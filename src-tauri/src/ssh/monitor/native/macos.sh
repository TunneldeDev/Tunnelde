export LC_ALL=C
printf '\n#native-hardware\n'
sysctl hw.memsize hw.logicalcpu hw.physicalcpu hw.packages hw.cpufrequency hw.cpufrequency_max machdep.cpu.brand_string kern.boottime vm.swapusage 2>/dev/null
printf '\n#native-time\n'; date +%s
printf '\n#native-load\n'; sysctl -n vm.loadavg 2>/dev/null
printf '\n#native-memory\n'; vm_stat 2>/dev/null
printf '\n#native-disk\n'
if [ -d /System/Volumes/Data ]; then df -kP /System/Volumes/Data; else df -kP /; fi
printf '\n#native-network\n'; netstat -ibn 2>/dev/null | head -512
printf '\n#native-storage\n'; ioreg -r -c IOBlockStorageDriver -d 2 -l 2>/dev/null | head -1600
# top's first CPU sample is since boot. Only the final, one-second interval is used.
printf '\n#native-cpu\n'; top -l 2 -s 1 -n 0 2>/dev/null
