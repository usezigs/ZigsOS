// Portrait pose sampling has no graphics or browser dependencies.
const smooth = (x) => { const p=Math.max(0,Math.min(1,x)); return p*p*(3-2*p); };
function blinkAt(time, start) {
  const age=time-start;
  if (age<0 || age>.31) return 0;
  if (age<.095) return smooth(age/.095);
  if (age<.13) return 1;
  return 1-smooth((age-.13)/.18);
}
function earAt(time,start) {
  const age=time-start;
  if (age<0 || age>1.8) return 0;
  return age<.35 ? smooth(age/.35)
    : (1-smooth((age-.35)/1.45)) * (1+.10*Math.sin((age-.35)*9.));
}

function lookAt(time,start,pace=1) {
  const age=(time-start)/pace;
  if (age<0 || age>6.6) return 0;
  if (age<1.8) return smooth(age/1.8);
  if (age<3.) return 1;
  return 1-smooth((age-3.)/3.6);
}

export function sceneSample(milliseconds) {
  const time=Math.max(0,Number.isFinite(milliseconds)?milliseconds:0)/1000;
  const cycle=time%61;
  const blink=Math.max(...[4.8,13.1,22.4,31.2,31.64,43.7,53.8].map(t=>blinkAt(cycle,t)));
  const leftEar=Math.max(earAt(cycle,8.4),earAt(cycle,35.2),earAt(cycle,56.1))*.027;
  const rightEar=-Math.max(earAt(cycle,18.2),earAt(cycle,47.6))*.022;
  const ease=smooth(time/2.5);
  // A quiet inhale, a longer release, then a short rest. The slight variation
  // prevents the chest from moving like a perfectly repeating metronome.
  const phase=((time+.10*Math.sin(time*.17))%6.8)/6.8;
  const respiration=phase<.34 ? smooth(phase/.34)
    : phase<.88 ? 1-smooth((phase-.34)/.54) : 0;
  const attention=time%97;
  const headTurn=Math.max(lookAt(attention,6.5),lookAt(attention,31.,1.16)*.78,
    lookAt(attention,66.5,.94)*.92)*.045;
  return { seconds:time,blink,leftEar,rightEar,
    headTurn,
    breath:respiration*ease,
    gust:(.32+.25*Math.sin(time*.29)+.16*Math.sin(time*.71))*ease,
    atmosphere:.60,x:0,y:0 };
}
