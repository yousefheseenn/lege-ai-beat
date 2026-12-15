import numpy as np, wave, os
SR=44100; BPM=88.0; BEAT=60/BPM; BAR=4*BEAT; BARS=4
DUR=BARS*BAR; N=int(round(DUR*SR))
rng=np.random.default_rng(7)

def bp(x,lo,hi):
    X=np.fft.rfft(x); f=np.fft.rfftfreq(len(x),1/SR)
    X[(f<lo)|(f>hi)]=0
    return np.fft.irfft(X,len(x))

def hp(x,lo): return bp(x,lo,SR/2-1)
def lp(x,hi): return bp(x,0,hi)

def add(buf,start,sig,g=1.0):
    i=int(round(start*SR))
    if i>=len(buf): return
    n=min(len(sig),len(buf)-i)
    buf[i:i+n]+=sig[:n]*g

def kick(dur=0.55):
    t=np.arange(int(dur*SR))/SR
    f=46+110*np.exp(-t*28); ph=2*np.pi*np.cumsum(f)/SR
    body=np.sin(ph)*np.exp(-t*7.5)
    click=lp(rng.standard_normal(len(t)),6000)*np.exp(-t*250)*0.35
    return np.tanh((body+click)*1.4)*0.95

def snare(dur=0.28):
    t=np.arange(int(dur*SR))/SR
    n=bp(rng.standard_normal(len(t)),220,8000)*np.exp(-t*17)
    tone=np.sin(2*np.pi*195*t)*np.exp(-t*24)*0.55
    return np.tanh((n*0.9+tone)*1.2)*0.9

def hat(dur=0.09,open_=False):
    d=0.16 if open_ else 0.075
    t=np.arange(int(dur*SR))/SR
    n=hp(rng.standard_normal(len(t)),7200)*np.exp(-t*(28 if open_ else 70))
    return n*0.6

def bass(freq,dur):
    t=np.arange(int(dur*SR))/SR
    sig=np.sin(2*np.pi*freq*t)
    for k in (2,3):
        sig+=np.sin(2*np.pi*freq*k*t)/(k**2.2)
    env=(1-np.exp(-t*300))*np.exp(-t*1.6)
    rel=np.ones(len(t)); rl=int(0.02*SR)
    if len(t)>rl: rel[-rl:]=np.linspace(1,0,rl)
    return np.tanh(sig*env*rel*0.9)*0.9

def piano(freq,dur,vel=1.0):
    t=np.arange(int(dur*SR))/SR
    sig=np.zeros(len(t))
    for k in range(1,7):
        det=1+0.0007*k*k
        sig+=np.sin(2*np.pi*freq*k*det*t)*np.exp(-t*(2.2+1.1*k))/(k**1.5)
    atk=np.minimum(t/0.004,1)
    return sig*atk*vel*0.5

def pluck(freq,dur,vel=1.0):
    t=np.arange(int(dur*SR))/SR
    sig=np.zeros(len(t))
    for k in range(1,5):
        sig+=np.sin(2*np.pi*freq*k*t)*np.exp(-t*(9+k*3))/(k**1.2)
    return sig*np.minimum(t/0.002,1)*vel*0.45

def pad(freqs,dur):
    t=np.arange(int(dur*SR))/SR
    L=np.zeros(len(t)); R=np.zeros(len(t))
    for f in freqs:
        for det,g in ((1.0,0.5),(-0.6,0.35),(1.6,0.35)):
            w=(t*f*(1+det*0.0016))%1.0
            s=2*w-1
            L+=lp(s,2400)*g; R+=lp(np.roll(s,7),2400)*g
    env=np.minimum(t/0.35,1)*np.minimum(np.maximum((dur-t)/0.5,0),1)
    return np.stack([L*env*0.11,R*env*0.11])

def write_wav(path,chans,peak_db=-3.0):
    x=chans if chans.ndim==2 else chans[None,:]
    p=np.max(np.abs(x)); 
    if p>0: x=x*(10**(peak_db/20)/p)
    d=(np.clip(x,-1,1).T*32767).astype('<i2')
    with wave.open(path,'wb') as w:
        w.setnchannels(x.shape[0]); w.setsampwidth(2); w.setframerate(SR); w.writeframes(d.tobytes())
    print(path, "%.2fs"%(x.shape[1]/SR), "%.2fMB"%(os.path.getsize(path)/1e6))

NOTE={'E1':41.20,'F#1':46.25,'G1':49.0,'A1':55.0,'B1':61.74,'C2':65.41,'D2':73.42,'E2':82.41,
      'E3':164.81,'G3':196.0,'A3':220.0,'B3':246.94,'C3':130.81,'D3':146.83,'F#3':185.0,
      'E4':329.63,'G4':392.0,'A4':440.0,'B4':493.88,'D5':587.33,'C4':261.63,'D4':293.66,'F#4':369.99,'B2':123.47,'A2':110.0,'G2':98.0}

# --- drums main ---
d=np.zeros(N)
pat=[(0,'k'),(1.75,'k'),(2.5,'k'),(1,'s'),(3,'s')]
for bar in range(BARS):
    off=bar*BAR
    for b,k in pat:
        if k=='k': add(d,off+b*BEAT,kick(),0.95)
        else: add(d,off+b*BEAT,snare(),0.85)
    if bar==2: add(d,off+3.5*BEAT,kick(),0.8)
    if bar==3: add(d,off+3.75*BEAT,snare(),0.55)
    for i in range(8):
        v=0.5 if i%2 else 0.28
        add(d,off+i*0.5*BEAT,hat(),v)
write_wav('loops/drums-main.wav',d)

# --- hats only ---
h=np.zeros(N)
for bar in range(BARS):
    off=bar*BAR
    for i in range(16):
        v=0.42 if i%4==0 else (0.2 if i%2 else 0.3)
        add(h,off+i*0.25*BEAT,hat(),v)
    add(h,off+3.5*BEAT,hat(open_=True),0.5)
write_wav('loops/hats.wav',h,peak_db=-8)

# --- bass ---
b=np.zeros(N)
line=[[(0,'E1',0.9),(1.5,'E1',0.5),(2,'G1',0.9),(3.5,'A1',0.4)],
      [(0,'E1',0.9),(1.5,'B1',0.5),(2,'G1',0.9),(3.5,'E1',0.4)],
      [(0,'C2',0.9),(1.5,'C2',0.5),(2,'G1',0.9),(3.5,'A1',0.4)],
      [(0,'D2',0.9),(1.5,'D2',0.5),(2,'A1',0.9),(3.5,'B1',0.6)]]
for bar in range(BARS):
    off=bar*BAR
    for bpos,name,dur in line[bar]:
        add(b,off+bpos*BEAT,bass(NOTE[name],dur*BEAT),0.9)
write_wav('loops/bass-sub.wav',lp(b,3000),peak_db=-6)

# --- keys melody ---
m=np.zeros(N)
mel=[[(0,'E4',1.0),(0.75,'G4',0.5),(1.5,'A4',0.75),(2.5,'B4',1.0),(3.5,'A4',0.5)],
     [(0,'G4',1.0),(0.75,'E4',0.5),(1.5,'D4',0.75),(2.5,'E4',1.25)],
     [(0,'C4',1.0),(0.75,'E4',0.5),(1.5,'G4',0.75),(2.5,'A4',0.75),(3.5,'G4',0.5)],
     [(0,'B4',1.25),(1.5,'A4',0.75),(2.5,'G4',1.0),(3.5,'E4',0.5)]]
for bar in range(BARS):
    off=bar*BAR
    for bpos,name,dur in mel[bar]:
        add(m,off+bpos*BEAT,piano(NOTE[name],dur*BEAT+0.35),0.9)
write_wav('loops/keys-melody.wav',np.stack([m,m*0.96]),peak_db=-6)

# --- pluck melody ---
p=np.zeros(N)
mel2=[[(0,'B4',0.5),(0.5,'A4',0.5),(1.0,'G4',0.5),(1.5,'A4',0.5),(2.0,'B4',0.75),(3.0,'D5',0.75)],
      [(0,'A4',0.5),(0.5,'G4',0.5),(1.0,'E4',0.75),(2.0,'G4',0.5),(2.5,'A4',0.75)],
      [(0,'G4',0.5),(0.5,'A4',0.5),(1.0,'B4',0.75),(2.0,'D5',0.5),(2.5,'B4',0.75)],
      [(0,'A4',1.0),(1.5,'G4',0.5),(2.0,'E4',1.25)]]
for bar in range(BARS):
    off=bar*BAR
    for bpos,name,dur in mel2[bar]:
        add(p,off+bpos*BEAT,pluck(NOTE[name],dur*BEAT+0.3),0.9)
write_wav('loops/pluck-melody.wav',np.stack([p*0.97,p]),peak_db=-7)

# --- pad chords ---
pd=np.zeros((2,N))
chords=[['E3','G3','B3'],['C3','E3','G3'],['G3','B3','D4'],['D3','F#3','A3']]
for bar in range(BARS):
    ch=pad([NOTE[n] for n in chords[bar]],BAR*1.05)
    i=int(round(bar*BAR*SR)); n=min(ch.shape[1],N-i)
    pd[:,i:i+n]+=ch[:,:n]
write_wav('loops/pad-chords.wav',pd,peak_db=-9)
