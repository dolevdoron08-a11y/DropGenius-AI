# Cuts the app's web fonts to one weight each, as TTF, for burning captions into videos. Needs: pip install fonttools brotli
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont as inst
for src,w,fam,out in [('sora',800,'DG Sora','DGSora'),('fredoka',600,'DG Fredoka','DGFredoka'),('figtree',800,'DG Figtree','DGFigtree')]:
    f=TTFont(f'node_modules/@fontsource-variable/{src}/files/{src}-latin-wght-normal.woff2'); ax={a.axisTag:a.defaultValue for a in f['fvar'].axes}; ax['wght']=w
    f=inst(f,ax); f.flavor=None
    for n in list(f['name'].names):
        if n.nameID in (1,4,16): n.string=fam
        elif n.nameID in (2,17): n.string='Regular'
        elif n.nameID==6: n.string=out
    f['OS/2'].usWeightClass=400; f.save(f'assets/fonts/{out}.ttf'); print(out,len(f.getGlyphOrder()), 0x2019 in f.getBestCmap(), 0xe9 in f.getBestCmap())
