# Four original backing tracks made from plain oscillators and noise. No samples, so nothing to license.
import numpy as np, subprocess, sys
SR=44100; rng=np.random.default_rng(5)
def hz(n): return 440*2**((n-69)/12)
def env(n,a,d): t=np.arange(n)/SR; return np.minimum(1,t/a)*np.exp(-np.maximum(0,t-a)/d)
def put(buf,at,s,g=1,pan=0):
    i=int(at*SR); s=s[:max(0,len(buf)-i)]; buf[i:i+len(s),0]+=s*g*np.cos((pan+1)*np.pi/4); buf[i:i+len(s),1]+=s*g*np.sin((pan+1)*np.pi/4)
def tone(f,d,kind,a=.005,dec=.3):
    n=int(d*SR); t=np.arange(n)/SR; s=0
    if kind=='pluck': s=sum(np.sin(2*np.pi*f*k*t)*np.exp(-t*k*2.2)/k for k in range(1,7))
    elif kind=='keys': s=np.sin(2*np.pi*f*t+1.6*np.exp(-t*4)*np.sin(2*np.pi*f*2*t))+.3*np.sin(2*np.pi*f*2*t)*np.exp(-t*6)
    elif kind=='pad': s=sum(np.sin(2*np.pi*f*(1+dt)*k*t+dt*900)/k**1.8 for dt in(-.003,0,.004) for k in range(1,6))/2
    elif kind=='bass': s=np.sin(2*np.pi*f*t)+.45*np.sin(4*np.pi*f*t)+.18*np.sin(6*np.pi*f*t)
    return s*env(n,a,dec)*np.minimum(1,(n-np.arange(n))/(.02*SR))
def kick(): n=int(.32*SR); t=np.arange(n)/SR; return np.sin(2*np.pi*(46*t+34*(1-np.exp(-t*30))/8*1.9))*np.exp(-t*11)
def noise(d,dec,hp): n=int(d*SR); x=rng.standard_normal(n); F=np.fft.rfft(x); fr=np.fft.rfftfreq(n,1/SR); F*=1/(1+np.exp(-(fr-hp)/300)); return np.fft.irfft(F,n)*np.exp(-np.arange(n)/SR/dec)
def track(name,bpm,chords,lead,style):
    b=60/bpm; bars=16; L=bars*4*b; buf=np.zeros((int((L+1.5)*SR),2)); mus=np.zeros_like(buf); duck=np.ones(len(buf)); K,S,H,O=kick(),noise(.2,.055,1400)+.0,noise(.06,.018,7000),noise(.2,.07,6500)
    for bar in range(bars):
        t0=bar*4*b; c=chords[bar%len(chords)]; full=bar>=2; lift=bar%8>=4
        for q in range(4):
            if full or q==0:
                at=t0+q*b
                if style!='calm' and (style=='house' or q in(0,2)):
                    put(buf,at,K,.9); i=int(at*SR); n=int(.22*SR); duck[i:i+n]=np.minimum(duck[i:i+n],.45+.55*np.linspace(0,1,n))
                if q in(1,3) and style!='calm': put(buf,at,S,.33)
        if style=='bounce' and full: put(buf,t0+2.5*b,K,.65)
        if full:
            for e in range(8 if style!='calm' else 4):
                step=b/2 if style!='calm' else b
                put(buf,t0+e*step,O if (style=='house' and e%2) else H,(.16 if e%2 else .1)*(1 if style!='calm' else .5),.25)
        for n in c:
            if style=='house': [put(mus,t0+x*b,tone(hz(n),.4*b,'keys',.004,.16),.12,(n%5-2)*.2) for x in(.5,1.25,2,2.75,3.5)]
            elif style=='bounce': [put(mus,t0+x*b,tone(hz(n),.6*b,'pluck',.003,.25),.13,(n%5-2)*.2) for x in(0,1.5,3)]
            else: put(mus,t0,tone(hz(n),4*b+.5,'pad',.5,6),.055,(n%5-2)*.2)
            if style=='warm': [put(mus,t0+x*b,tone(hz(n),1.4*b,'keys',.005,.6),.08,(n%5-2)*.25) for x in(0,1.5,2.5)]
        r=c[0]-24 if c[0]>55 else c[0]-12
        for x,d in {'house':[(0,.45),(.75,.4),(1.5,.45),(2.5,.4),(3.25,.4)],'bounce':[(0,.9),(1.5,.45),(2.5,.7)],'warm':[(0,1.4),(2.5,1)],'calm':[(0,3.6)]}[style]: put(mus,t0+x*b,tone(hz(r),d*b,'bass',.008,.5),.34)
        if lift or bar<2:
            for k,x in enumerate(lead[bar%2]):
                if x is not None: put(mus,t0+k*b/2,tone(hz(x),.55,'pluck' if style in('house','bounce') else 'keys',.003,.3),.12,.35*(-1)**k); put(mus,t0+k*b/2+b*.75,tone(hz(x),.5,'pluck',.003,.25),.045,-.6*(-1)**k)
    buf+=mus*duck[:,None]; buf=buf[:int(L*SR)]; n=int(1.2*SR); buf[-n:]*=np.linspace(1,0,n)[:,None]; buf=np.tanh(buf/np.abs(buf).max()*1.5); buf*=.89/np.abs(buf).max()
    p=subprocess.run(['ffmpeg','-y','-v','error','-f','f32le','-ar',str(SR),'-ac','2','-i','-','-c:a','aac','-b:a','128k',f'assets/music/{name}.m4a'],input=buf.astype('f4').tobytes()); print(name,round(L,1),'s')
N=None
track('upbeat',122,[[57,60,64,67],[53,57,60,64],[60,64,67,71],[55,59,62,65]],[[76,N,79,76,N,74,72,N],[72,N,74,76,N,79,N,76]],'house')
track('bounce',96,[[50,53,57,60],[48,52,55,59],[46,50,53,57],[48,52,55,57]],[[74,N,N,77,N,74,N,72],[69,N,72,N,74,N,N,N]],'bounce')
track('warm',88,[[53,57,60,64],[52,55,59,62],[50,53,57,60],[48,52,55,59]],[[N,72,N,76,N,N,74,N],[72,N,N,69,N,67,N,N]],'warm')
track('calm',76,[[48,55,59,64],[45,52,57,60],[53,57,60,67],[43,50,59,62]],[[N,N,76,N,N,N,74,N],[N,71,N,N,67,N,N,N]],'calm')
