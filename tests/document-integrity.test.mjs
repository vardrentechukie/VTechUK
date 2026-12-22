import test from "node:test";
import assert from "node:assert/strict";
import {documentFileUnchanged} from "../src/server/document-integrity.ts";
const attachment={path:"org/documents/random",name:"document.pdf",type:"application/pdf",size:50,sha256:"a".repeat(64)};
test("ordinary record writes cannot attach or replace stored files",()=>{assert.equal(documentFileUnchanged(null,{attachment}),false);assert.equal(documentFileUnchanged({attachment},{attachment:{...attachment,path:"other/path"}}),false);assert.equal(documentFileUnchanged({attachment},{attachment}),true);});
test("ordinary record writes cannot forge or alter a source reference",()=>{assert.equal(documentFileUnchanged(null,{sourceRef:"DOC-1"}),false);assert.equal(documentFileUnchanged({sourceRef:"DOC-1"},{sourceRef:"DOC-2"}),false);assert.equal(documentFileUnchanged({sourceRef:"DOC-1"},{sourceRef:"DOC-1"}),true);});
