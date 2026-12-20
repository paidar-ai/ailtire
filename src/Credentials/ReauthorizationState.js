const fs=require('node:fs/promises');
const crypto=require('node:crypto');

// Small server-owned durable marker store. It contains only hashed lifecycle
// keys and booleans; no refresh/access token material is persisted.
class ReauthorizationState {
    #file; #pending=Promise.resolve();
    constructor(filePath) { if (typeof filePath!=='string'||!filePath) throw new Error('Reauthorization state path required'); this.#file=filePath; }
    #id(key) { return crypto.createHash('sha256').update(String(key)).digest('hex'); }
    async #read() { try { const value=JSON.parse(await fs.readFile(this.#file,'utf8')); return value && typeof value==='object' && !Array.isArray(value) ? value : {}; } catch (error) { if (error.code==='ENOENT') return {}; throw new Error('Reauthorization state unavailable'); } }
    async #write(value) {
        const temporary=`${this.#file}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(temporary,JSON.stringify(value),{encoding:'utf8',mode:0o600});
        await fs.rename(temporary,this.#file);
    }
    async load(key) { const value=await this.#read(); return value[this.#id(key)]===true; }
    async save(key) { this.#pending=this.#pending.then(async()=>{const value=await this.#read();value[this.#id(key)]=true;await this.#write(value);}); return this.#pending; }
    async clear(key) { this.#pending=this.#pending.then(async()=>{const value=await this.#read();delete value[this.#id(key)];await this.#write(value);}); return this.#pending; }
}
module.exports=ReauthorizationState;
