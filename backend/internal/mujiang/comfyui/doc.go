// Package comfyui 放幕匠本机 ComfyUI 的独立逻辑，不依赖 internal/app。
//
// 这里的函数目前只有签名，实现排在 T1（上游同步）之后，设计见
// docs/mujiang/设计-M6-M9.md。对应测试先写好并跳过，实现时去掉 t.Skip。
package comfyui
