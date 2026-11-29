import { App, Alert, Button, Dropdown, Skeleton, Tooltip } from "antd";
import { useCallback, useEffect, useState } from "react";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { CollectionHeader } from "@/components/layout/collection-header";
import { addSkill, deleteSkill, forkSkill, getSkill, likeSkill, listSkills, removeSkill, syncSkill, unlikeSkill, type Skill } from "@/services/api/skills";
import { getAssistantSettings, isAssistantSettingsUnavailableError, updateAssistantSettings } from "@/services/api/assistant-settings";
import { SkillEditorDrawer } from "./skill-editor-drawer";
import { SkillInstallModal } from "./skill-install-modal";
import { SkillDetailModal } from "./skill-detail-drawer";
import { skillFailureMessage } from "./skill-feedback";
import { MoreHorizontal, RefreshCw } from "lucide-react";
import { Switch } from "@/components/ui/base/switch";
import { fallbackSkillCategories, skillOrigin } from "./skill-catalog";
import "./skills.css";

const SKILL_PAGE_SIZE = 20;

export default function LocalSkillsPage() {
    const { message, modal } = App.useApp();
    const [local, setLocal] = useState<Skill[]>([]);
    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);
    const [busy, setBusy] = useState(false);
    const [detail, setDetail] = useState<Skill | null>(null);
    const [edit, setEdit] = useState<Skill | null>(null);
    const [editorOpen, setEditorOpen] = useState(false);
    const [installOpen, setInstallOpen] = useState(false);
    const [scriptAutoRun, setScriptAutoRun] = useState(false);
    const [scriptLoadState, setScriptLoadState] = useState<"loading" | "ready" | "error" | "unavailable">("loading");
    const [scriptLoadError, setScriptLoadError] = useState("");
    const [scriptReloadKey, setScriptReloadKey] = useState(0);
    const [scriptSaving, setScriptSaving] = useState(false);
    const reload = useCallback(() => setRevision(n => n + 1), []);
    useEffect(() => {
        let cancelled = false;
        setScriptLoadState("loading");
        setScriptLoadError("");
        getAssistantSettings()
            .then((settings) => {
                if (cancelled) return;
                setScriptAutoRun(settings.skillScriptAutoRun);
                setScriptLoadState("ready");
            })
            .catch((err) => {
                if (cancelled) return;
                if (isAssistantSettingsUnavailableError(err)) { setScriptLoadState("unavailable"); return; }
                // 读取失败时不能沿用默认 OFF，否则会把实际已开启的设置显示成需要确认。
                setScriptLoadState("error");
                setScriptLoadError(err instanceof Error ? err.message : "读取技能脚本设置失败");
            });
        return () => { cancelled = true; };
    }, [scriptReloadKey]);
    const toggleScriptAutoRun = async (checked: boolean) => {
        setScriptSaving(true);
        try {
            const settings = await updateAssistantSettings({ skillScriptAutoRun: checked });
            setScriptAutoRun(settings.skillScriptAutoRun);
            message.success(settings.skillScriptAutoRun ? "已开启自动运行技能脚本" : "已关闭自动运行技能脚本");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "保存技能脚本设置失败");
        } finally {
            setScriptSaving(false);
        }
    };
    useEffect(() => {
        let stale = false;
        setLoading(true); setError("");
        const timer = setTimeout(() => {
            const clampPage = (nextTotal: number) => {
                setTotal(nextTotal);
                const maxPage = Math.max(1, Math.ceil(nextTotal / SKILL_PAGE_SIZE));
                if (page > maxPage) { setPage(maxPage); return false; }
                return true;
            };
            const work = listSkills({ scope: "mine", page, pageSize: SKILL_PAGE_SIZE, search: query }).then(value => { if (!stale && clampPage(value.totalCount)) setLocal(value.skills); });
            void work.catch(e => { if (!stale) setError(e.message || "暂时无法读取技能"); }).finally(() => { if (!stale) setLoading(false); });
        }, 200);
        return () => { stale = true; clearTimeout(timer); };
    }, [page, query, revision]);
    const action = async (work: () => Promise<unknown>, done?: string, failure = "操作未完成", nextStep = "请保留当前内容，稍后重试。") => {
        setBusy(true);
        try { await work(); if (done) { message.success(done); reload(); } } catch (e) { message.error(skillFailureMessage(e, failure, nextStep)); } finally { setBusy(false); }
    };
    const openLocal = async (skill: Skill) => action(async () => { setDetail((await getSkill(skill.skillId)).skill); }, undefined, "无法打开技能详情", "请刷新“我的技能”后重新打开。");
    const openEditor = (skill?: Skill) => { setDetail(null); setEdit(skill || null); setEditorOpen(true); };
    const deleteLocal = (skill: Skill) => modal.confirm({ title: `删除本机的“${skill.skillName}”？`, content: "本机技能文件和历史版本会被删除。", okText: "删除本机技能", cancelText: "取消", okButtonProps: { danger: true }, onOk: async () => { await deleteSkill(skill.skillId); setDetail(null); reload(); } });
    const scriptAutoRunControl = scriptLoadState === "unavailable" ? undefined : (
        <div className="skill-script-autorun" role="group" aria-label="技能脚本设置">
            {scriptLoadState === "error" ? (
                <Tooltip title={scriptLoadError || "读取技能脚本设置失败，暂时无法修改。"} placement="bottomRight">
                    <span id="skill-script-autorun-error" role="status" className="skill-script-autorun-error">
                        读取失败
                        <button type="button" className="skill-script-autorun-retry" onClick={() => setScriptReloadKey((key) => key + 1)}>重试</button>
                    </span>
                </Tooltip>
            ) : null}
            <Tooltip title="打开后，助手运行技能里的脚本前不再询问。脚本在技能副本里运行，拿不到你的 API Key。" placement="bottomRight">
                <label className="skill-script-autorun-toggle">
                    <span>自动运行技能脚本</span>
                    <Switch
                        size="sm"
                        checked={scriptAutoRun}
                        loading={scriptLoadState === "loading" || scriptSaving}
                        disabled={scriptLoadState !== "ready" || scriptSaving}
                        aria-label="自动运行技能脚本"
                        aria-describedby={scriptLoadState === "error" ? "skill-script-autorun-error" : undefined}
                        onChange={(checked) => void toggleScriptAutoRun(checked)}
                    />
                </label>
            </Tooltip>
        </div>
    );
    const headerProps = {
        title: "技能",
        navigationLabel: "技能分类",
        tabs: [{ value: "mine", label: "我的技能" }],
        value: "mine",
        onChange: () => {},
        trailing: scriptAutoRunControl,
    };
    return <WorkspacePage className="local-skills-page collection-page" scroll={false}>
            <CollectionHeader
                {...headerProps}
                search={{ value: query, placeholder: "搜索技能", onChange: (value) => { setQuery(value); setPage(1); } }}
                actions={<button type="button" className="assets-header-compact-button" aria-label="刷新技能" title="刷新技能" disabled={loading} aria-busy={loading} onClick={reload}><RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} /></button>}
                createItems={[
                    { key: "create", label: "创建技能", onClick: () => openEditor() },
                    { key: "import", label: "导入文件", onClick: () => setInstallOpen(true) },
                ]}
            />
            <div className="local-skills-content">
            {error ? <Alert type="error" showIcon title={error} action={<Button size="small" onClick={reload}>重试</Button>} /> : loading ? <Skeleton active paragraph={{ rows: 6 }} /> : <>
                {local.map(skill => {
                    const origin = skillOrigin(skill);
                    return <article className="workspace-list-row" key={skill.skillId}>
                    <div className="workspace-list-copy">
                        <h2><button type="button" className="workspace-item-title" onClick={() => void openLocal(skill)}>{skill.skillName}</button></h2>
                    </div>
                    <div className="workspace-list-controls">
                        <Tooltip title={origin.hint}><span className="skill-origin-label">{origin.label}</span></Tooltip>
                        <Button size="small" onClick={() => void openLocal(skill)} disabled={busy}>查看详情</Button>
                        <label className="local-skills-toggle"><span>{skill.isAdded ? "已启用" : "已停用"}</span><Switch size="sm" aria-label={`启用${skill.skillName}`} checked={skill.isAdded} disabled={busy} onChange={() => void action(() => skill.isAdded ? removeSkill(skill.skillId) : addSkill(skill.skillId), skill.isAdded ? "已停用，不再供助手选择" : "已启用")} /></label>
                        {(skill.isOwner || skill.sourceType === "builtin") && <Dropdown trigger={["click"]} menu={{ items: [
                            ...(skill.isOwner ? [
                                { key: "edit", label: "编辑技能", onClick: () => void action(async () => openEditor((await getSkill(skill.skillId)).skill), undefined, "无法打开技能编辑", "请刷新“我的技能”后重新打开。") },
                            ] : skill.sourceType === "builtin" ? [{ key: "copy", label: "创建私人副本", onClick: () => void action(async () => openEditor((await forkSkill(skill.skillId)).skill), "已创建私人副本") }] : []),
                            ...(skill.isOwner ? [{ type: "divider" as const }, { key: "delete", label: "删除技能", danger: true, onClick: () => deleteLocal(skill) }] : []),
                        ] }}><Button type="text" size="small" aria-label={`管理${skill.skillName}`} disabled={busy} icon={<MoreHorizontal className="size-4" />} /></Dropdown>}
                    </div>
                </article>; })}
                {total === 0 ? <p className="local-skills-empty">没有找到技能。可以创建技能或导入自己的 SKILL.md。</p> : null}
            </>}
            </div>
            {!loading && !error && (total > SKILL_PAGE_SIZE || page > 1) ? <nav className="local-skills-pagination" aria-label="技能分页"><Button disabled={page <= 1} onClick={() => setPage(n => n - 1)}>上一页</Button><span>第 {page} / {Math.max(1, Math.ceil(total / SKILL_PAGE_SIZE))} 页 · 共 {total} 项</span><Button disabled={page * SKILL_PAGE_SIZE >= total} onClick={() => setPage(n => n + 1)}>下一页</Button></nav> : null}
        <SkillDetailModal
            skill={detail}
            loading={false}
            mutating={busy}
            categories={fallbackSkillCategories}
            onClose={() => setDetail(null)}
            onEdit={openEditor}
            onAdd={(skill) => void action(async () => {
                const res = skill.isAdded ? await removeSkill(skill.skillId) : await addSkill(skill.skillId);
                setDetail(res.skill);
            }, skill.isAdded ? "已停用，不再供助手选择" : "已启用")}
            onLike={(skill) => void action(async () => {
                const res = skill.isLike ? await unlikeSkill(skill.skillId) : await likeSkill(skill.skillId);
                setDetail(res.skill);
            })}
            onSync={(skill) => void action(async () => {
                const res = await syncSkill(skill.skillId);
                setDetail(res.skill);
            }, "已同步最新 GitHub 提交", "GitHub 技能同步失败")}
        />
        <SkillEditorDrawer open={editorOpen} skill={edit} onClose={() => setEditorOpen(false)} onSaved={() => { setEditorOpen(false); reload(); }} />
        <SkillInstallModal open={installOpen} onClose={() => setInstallOpen(false)} onManualCreate={() => { setInstallOpen(false); openEditor(); }} onInstalled={() => { setInstallOpen(false); reload(); }} />
    </WorkspacePage>;
}
