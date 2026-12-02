import { createRoot } from "react-dom/client";
import { VideoReviewBadge } from "@/mujiang/storyboard/video-review-badge";

createRoot(document.getElementById("root")!).render(<VideoReviewBadge review={{status:"warning",shots:[{
    id:"shot-2",startSeconds:4,endSeconds:13,contactSheetUrl:"/api/resources/test-sheet/file",sceneCuts:[5,6,7],
    speechDetected:true,warnings:["镜头内切换 3 次","第 4–13 秒检测到人声，但本行没有台词"],
}]}} />);
