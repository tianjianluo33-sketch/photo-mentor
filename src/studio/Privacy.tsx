import { useRef, useState } from "react";

export function Privacy() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [feedback, show] = useState("");
  const address = import.meta.env.VITE_FRAME_SUPPORT_EMAIL?.trim();
  const contact =
    address && /^[a-z0-9._+-]+@[a-z0-9.-]+[.][a-z]+$/i.test(address)
      ? address
      : "";
  function report() {
    const summary =
      "FRAME 网页版 · " +
      new Date().toISOString().slice(0, 16).replace("T", " ") +
      " UTC\n遇到问题的功能：\n操作步骤：\n预期结果和实际情况：";
    show(summary);
  }
  return (
    <>
      <button
        type="button"
        className="link dataInfo"
        onClick={() => dialog.current?.showModal()}
      >
        隐私与数据管理
      </button>
      <dialog
        ref={dialog}
        aria-label="隐私与数据管理"
        onClose={() => show("")}
        className="dataDialog"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <article className="stack">
          <div className="row between">
            <h2>隐私与数据管理</h2>
            <button
              className="soft"
              type="button"
              onClick={() => dialog.current?.close()}
            >
              关闭
            </button>
          </div>
          <p>FRAME 网页版 · 2026 年 12 月 23 日更新</p>
          <h3>留在设备上的内容</h3>
          <p>
            普通取景、智能构图、快速调色和草稿在本机处理。轮廓跟拍在本机读取预览画面和可选的手机方向，用于跟踪背景、判断人物站位。关闭引导后停止跟踪。草稿只保存在当前页面内存中，关闭或刷新页面后无法恢复。请在相册或下载目录确认已保存。
          </p>
          <p>
            拍摄偏好、外观和智能取景开关保存在此浏览器。学习开启时，确认保存后最多记录
            15
            次风格与跟拍题材。可选择本次不记住，或在拍摄偏好里关闭学习并保存、重置偏好。
          </p>
          <h3>照片与 AI</h3>
          <p>
            请取得被拍者同意。选择云端分析后，项目服务会把最长边 1280
            像素的压缩照、镜头或相册来源、画幅、拍摄重点、用户类型和最多两种偏好风格提交给
            OpenAI。相似实拍比对还会使用原片的压缩版和最多 25
            张候选缩略图。生图和云端姿势推测需另行操作。
          </p>
          <p>
            相册逐张确认。取景页可关掉自动分析，取消勾选立即停止后续自动发送。撤回不能收回已经发出的请求。项目服务在内存暂存压缩照和分析结果约
            10
            分钟。可在结果页结束并清除暂存，退出时也会尝试清除。网络中断时等待过期清理。
          </p>
          <p>
            模型服务商按自己的设置处理数据，保留时间可能更长。请参阅
            <a
              href="https://developers.openai.com/api/docs/guides/your-data"
              target="_blank"
              rel="noreferrer"
            >
              OpenAI 数据说明
            </a>
            和
            <a
              href="https://www.anthropic.com/legal/privacy"
              target="_blank"
              rel="noreferrer"
            >
              Anthropic 隐私说明
            </a>
            。
          </p>
          <h3>其他联网功能</h3>
          <p>
            拍摄伙伴发送问题和最近至多两轮文字给界面标注的服务商。若启用
            Claude，主动请求偏好总结、方案建议或重排时还会发送所需的偏好统计、场景文字或候选摘要。离开对话会清空页面中的消息。
          </p>
          <p>
            图库通过 Openverse 和 Wikimedia Commons
            检索关键词、分类并从素材站点加载图片。天气查询向 Open-Meteo
            提交城市名或所选地坐标。模特屏只同步短时动作数据，拿到链接的人可以查看，结束带拍即可停止共享。
          </p>
          <p>
            项目用随机操作编号、调用时间、类型和额度做去重及预算统计，按滚动 24
            小时计算，后续清理时移除过期记录。短期限流会使用网络地址。托管与第三方服务也可能按各自政策处理网络日志。
          </p>
          <h3>帮助与反馈</h3>
          <p>
            如需协助，请通过收到体验链接的渠道联系提供者。只提供功能名称、操作时间和出错步骤。请勿发送照片、对话、精确位置或分享链接。
          </p>
          <button className="soft" type="button" onClick={report}>
            准备不附照片的反馈
          </button>
          {feedback && (
            <div className="stack">
              <textarea
                aria-label="反馈草稿"
                value={feedback}
                rows={5}
                onChange={(e) => show(e.target.value)}
              />
              {contact ? (
                <a
                  href={
                    "mailto:" +
                    contact +
                    "?subject=FRAME%20反馈&body=" +
                    encodeURIComponent(feedback)
                  }
                >
                  打开邮件草稿
                </a>
              ) : (
                <small>长按或选中复制，再通过收到体验链接的渠道反馈。</small>
              )}
              <small>草稿不会自动发送。关闭窗口后清空。</small>
            </div>
          )}
          <button
            className="soft"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            返回
          </button>
        </article>
      </dialog>
    </>
  );
}
