import Github from "@lobehub/icons/es/Github";
import { getDesktopAppBinding } from "@/services/desktop-runtime";

export function WorkspaceSidebarSocialLinks() {
    const openGitHub = async (event: React.MouseEvent<HTMLAnchorElement>) => {
        const openInBrowser = getDesktopAppBinding()?.OpenBeefTVGitHub;
        if (!openInBrowser) return;
        event.preventDefault();
        await openInBrowser();
    };

    return (
        <div className="app-workspace-social-links">
            <a
                className="app-workspace-social-action"
                href="https://github.com/Slash214/mujiang-studio-tv"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="打开幕匠 Studio TV GitHub 仓库"
                title="幕匠 Studio TV · GitHub"
                onClick={openGitHub}
            >
                <Github aria-hidden="true" />
            </a>
        </div>
    );
}
