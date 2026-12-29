// Filtered airflow and a short mechanical relay transient. All nodes are
// local and created on demand, after an explicit click on the audio control.
export function createFanSound(){
  const context=new AudioContext();
  const noise=context.createBuffer(1,context.sampleRate*2,context.sampleRate);
  const samples=noise.getChannelData(0);
  for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;
  const source=context.createBufferSource();
  source.buffer=noise; source.loop=true;
  const air=context.createBiquadFilter();
  air.type='lowpass';air.frequency.value=160;
  const motor=context.createBiquadFilter();
  motor.type='peaking';motor.frequency.value=55;motor.Q.value=7;motor.gain.value=13;
  const volume=context.createGain();
  volume.gain.value=0;
  source.connect(air).connect(motor).connect(volume).connect(context.destination);
  source.start();
  let wasOn=false;
  return {
    resume(){return context.resume()},
    power(on:boolean,immediate=false){
      if(wasOn===on)return;
      wasOn=on;
      const now=context.currentTime;
      if(!immediate){
        const relay=context.createBufferSource();
        relay.buffer=noise;
        const click=context.createGain();
        click.gain.setValueAtTime(.075,now);
        click.gain.exponentialRampToValueAtTime(.0001,now+.056);
        relay.connect(click).connect(context.destination);
        relay.start(now,0,.06);
      }
      for(const [param,end] of [[volume.gain,on?.14:0],[air.frequency,on?960:160],[motor.frequency,on?193:55]] as const){
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value,now);
        param.linearRampToValueAtTime(end,now+(immediate?.08:on?1.75:.8));
      }
    },
    close(){void context.close()}
  };
}
