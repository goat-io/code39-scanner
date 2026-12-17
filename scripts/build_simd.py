# Minimal portable WebAssembly SIMD kernel: normalized 40-value dot product.
# Generates a wasm32 module without requiring a compiler toolchain.
from pathlib import Path
def leb(n):
 b=[]
 while n>=128:b.append((n&127)|128);n>>=7
 return bytes(b+[n])
def section(i,b):return bytes([i])+leb(len(b))+b
def name(s):return leb(len(s))+s.encode()
def simd(op):return b'\xfd'+leb(op)
def get(i):return b'\x20'+leb(i)
# (inputOffset:i32, templateOffset:i32) -> f32
type_s=bytes([1,0x60,2,0x7f,0x7f,1,0x7d])
func_s=bytes([1,0])
mem_s=bytes([1,0,2]) # 128 KiB
exp_s=bytes([2])+name('memory')+bytes([2,0])+name('dot')+bytes([0,0])
body=bytes([1,1,0x7b]) # local 2 = v128
for i in range(10):
 for j in [0,1]:body+=get(j)+simd(0)+leb(2)+leb(i*16)
 body+=simd(0xe6)
 if i:body+=get(2)+simd(0xe4)
 body+=b'\x21\x02'
for lane in range(4):
 body+=get(2)+simd(0x1f)+bytes([lane])
 if lane:body+=b'\x92'
body+=b'\x0b'
code_s=b'\x01'+leb(len(body))+body
Path('dist/dot.wasm').write_bytes(b'\x00asm\x01\x00\x00\x00'+section(1,type_s)+section(3,func_s)+section(5,mem_s)+section(7,exp_s)+section(10,code_s))
