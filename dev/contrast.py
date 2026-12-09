def lin(c):
    c = c/255
    return c/12.92 if c <= 0.03928 else ((c+0.055)/1.055)**2.4
def L(rgb):
    r,g,b = [lin(x) for x in rgb]
    return 0.2126*r+0.7152*g+0.0722*b
def ratio(a,b):
    la,lb = L(a),L(b)
    hi,lo = max(la,lb),min(la,lb)
    return (hi+0.05)/(lo+0.05)
def over(fg, alpha, bg):
    return tuple(alpha*f + (1-alpha)*b for f,b in zip(fg,bg))
def hexs(h): return tuple(int(h[i:i+2],16) for i in (1,3,5))
S1=hexs('#1c1c1e'); S2=hexs('#2c2c2e'); BG=hexs('#000000'); S3=hexs('#3a3a3c')
LBL=(255,255,255)
L2=over((235,235,245),0.62,S1); L2b=over((235,235,245),0.62,S2); L2bg=over((235,235,245),0.62,BG)
ACC=hexs('#4da3ff'); GOOD=hexs('#30d158'); WARN=hexs('#ff9f0a'); BAD=hexs('#ff453a')
BLUE=hexs('#0a84ff')
TOP1=tuple(0.09*a+0.91*b for a,b in zip(BLUE,S1))
FILL=over((120,120,128),0.20,S1)
L2fill=over((235,235,245),0.62,FILL)
pairs = [
 ('본문 #fff / #000', LBL, BG),
 ('본문 #fff / surface-1', LBL, S1),
 ('본문 #fff / surface-2', LBL, S2),
 ('보조 label-2 / #000', L2bg, BG),
 ('보조 label-2 / surface-1', L2, S1),
 ('보조 label-2 / surface-2', L2b, S2),
 ('보조 label-2 / top1 tint', over((235,235,245),0.62,TOP1), TOP1),
 ('액센트 글자 #4da3ff / surface-1', ACC, S1),
 ('액센트 글자 / #000', ACC, BG),
 ('good #30d158 / surface-1', GOOD, S1),
 ('warn #ff9f0a / surface-1', WARN, S1),
 ('warn / surface-2', WARN, S2),
 ('white / accent button', LBL, BLUE),
 ('label-2 / fill pill', L2fill, FILL),
 ('white / fill pill', LBL, FILL),
 ('white / error toast', LBL, over((255,69,58),0.94,S1)),
 ('label-3 / surface-1 (장식)', over((235,235,245),0.36,S1), S1),
]
for name,a,b in pairs:
    print(f'{ratio(a,b):5.2f}:1  {name}')
