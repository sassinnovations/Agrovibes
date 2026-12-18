import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { likeHomePost, saveHomePost, unlikeHomePost, unsaveHomePost } from "../../api/home";
import { addPostToStory } from "../../api/posts";
import type { HomePost } from "../../api/types";
import { useAuth } from "../../auth/AuthContext";
import { ForwardMessageModal } from "../messages/ForwardMessageModal";
import { dropCaption, dropMusicLabel, isDropPost, postShowsMusicRow } from "../../utils/feedOrder";
import { buildPostChatMessage } from "../../utils/postShare";
import { ProfileReelViewer } from "../profile/ProfileReelViewer";
import { webProfilePath } from "../../utils/profilePath";
import { resolveWebPostVideoUrl } from "../../utils/videoUrl";
import { CommentPanel } from "./CommentPanel";
import { PostLikesSheet } from "./PostLikesSheet";
import { PostMediaCarousel } from "./PostMediaCarousel";
import { ReelIcon } from "./ReelIcon";
import { ReelLikeBurst } from "./ReelLikeBurst";
import "./PostCard.css";

function isReel(post: HomePost) {
  return isDropPost(post);
}

function galleryUrls(post: HomePost) {
  const urls = (post.imageUrls || []).filter(Boolean);
  if (urls.length) return urls;
  if (post.imageUrl) return [post.imageUrl];
  return [];
}

type Props = {
  post: HomePost;
  reelPosts?: HomePost[];
};

export function PostCard({ post, reelPosts = [] }: Props) {
  const { token, user } = useAuth();
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const reelTapTimeoutRef = useRef<number | null>(null);
  const [liked, setLiked] = useState(!!post.viewerHasLiked);
  const [likes, setLikes] = useState(post.likesCount);
  const [commentsCount, setCommentsCount] = useState(post.commentsCount);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [inView, setInView] = useState(false);
  const [videoAspectRatio, setVideoAspectRatio] = useState<string | null>(null);
  const [muted, setMuted] = useState(true);
  const [reelViewerOpen, setReelViewerOpen] = useState(false);
  const [openCommentsInViewer, setOpenCommentsInViewer] = useState(false);
  const [saved, setSaved] = useState(!!post.viewerHasSaved);
  const [likeBurst, setLikeBurst] = useState(0);
  const [likesOpen, setLikesOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const images = galleryUrls(post);
  const videoSrc = resolveWebPostVideoUrl(post);
  const reel = isReel(post);
  const caption = dropCaption(post.caption);
  const musicLabel = dropMusicLabel(post);
  const showMusic = postShowsMusicRow(post) && !!musicLabel;
  const poster = post.thumbnailUrl || post.imageUrl || post.imageUrls?.[0] || undefined;
  const likeColor = liked ? "#c9ff35" : "currentColor";
  const authorProfilePath = webProfilePath(post.userId, user?.id);

  const reelList = reelPosts.length ? reelPosts : reel && videoSrc ? [post] : [];
  const reelIndex = reelList.findIndex((p) => p.id === post.id);

  useEffect(() => {
    const root = mediaRef.current;
    if (!root || !videoSrc) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setInView(entry.isIntersecting && entry.intersectionRatio >= 0.45);
      },
      { threshold: [0.35, 0.45, 0.55, 0.7] }
    );

    observer.observe(root);
    return () => observer.disconnect();
  }, [videoSrc]);

  useEffect(() => {
    setCommentsCount(post.commentsCount);
  }, [post.commentsCount, post.id]);

  useEffect(() => {
    const onCount = (evt: Event) => {
      const data = (evt as CustomEvent<{ postId?: number; commentsCount?: number }>).detail;
      if (Number(data?.postId) !== post.id) return;
      if (Number.isFinite(Number(data?.commentsCount))) {
        setCommentsCount(Number(data.commentsCount));
      }
    };
    window.addEventListener("cropvibe:comments-count-changed", onCount as EventListener);
    return () => window.removeEventListener("cropvibe:comments-count-changed", onCount as EventListener);
  }, [post.id]);

  useEffect(() => {
    setSaved(!!post.viewerHasSaved);
  }, [post.viewerHasSaved, post.id]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoSrc) return;

    if (inView) {
      el.muted = muted;
      void el.play().catch(() => {
        el.muted = true;
        setMuted(true);
        void el.play().catch(() => {});
      });
    } else {
      el.pause();
      if (!reel) el.currentTime = 0;
    }
  }, [inView, videoSrc, muted, reel]);

  useEffect(() => {
    return () => {
      if (reelTapTimeoutRef.current) {
        window.clearTimeout(reelTapTimeoutRef.current);
        reelTapTimeoutRef.current = null;
      }
    };
  }, []);

  const toggleLike = async () => {
    if (!token || busy) return;
    setBusy(true);
    try {
      if (liked) {
        const res = await unlikeHomePost(token, post.id);
        setLiked(res.liked);
        setLikes(res.likesCount);
      } else {
        const res = await likeHomePost(token, post.id);
        setLiked(res.liked);
        setLikes(res.likesCount);
      }
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  const sharePost = () => {
    if (!token) {
      const url = `${window.location.origin}/watch/${post.id}`;
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(url).then(
          () => window.alert("Link copied."),
          () => window.prompt("Copy this link:", url)
        );
      } else {
        window.prompt("Copy this link:", url);
      }
      return;
    }
    setShareOpen(true);
  };

  const toggleSave = async () => {
    if (!token || saveBusy) return;
    const nextSaved = !saved;
    setSaveBusy(true);
    setSaved(nextSaved);
    try {
      const res = nextSaved ? await saveHomePost(token, post.id) : await unsaveHomePost(token, post.id);
      setSaved(!!res.saved);
    } catch {
      setSaved(!nextSaved);
      window.alert("Could not update saved posts. Please try again.");
    } finally {
      setSaveBusy(false);
    }
  };

  const openReelFullscreen = () => {
    if (!reel || !videoSrc) return;
    setOpenCommentsInViewer(false);
    setReelViewerOpen(true);
  };

  const likeFromDoubleTap = async () => {
    setLikeBurst((n) => n + 1);
    if (!token || liked || busy) return;
    await toggleLike();
  };

  const openLikes = () => {
    if (!likes && !liked) return;
    setLikesOpen(true);
  };

  const broadcastCommentsCount = (count: number) => {
    setCommentsCount(count);
    window.dispatchEvent(
      new CustomEvent("cropvibe:comments-count-changed", {
        detail: { postId: post.id, commentsCount: count }
      })
    );
  };

  const openComments = () => {
    if (typeof window !== "undefined" && window.location.pathname === "/") {
      window.dispatchEvent(
        new CustomEvent("cropvibe:open-right-comments", {
          detail: { postId: post.id, commentsCount, postUserName: post.userName }
        })
      );
      return;
    }
    setCommentsOpen(true);
  };

  return (
    <article className={`post-card${reel ? " post-card--reel" : ""}`}>
      <header className="post-card__head">
        {authorProfilePath ? (
          <Link to={authorProfilePath} className="post-card__author">
            <span className="post-card__avatar">
              {post.authorAvatarUrl ? (
                <img src={post.authorAvatarUrl} alt="" />
              ) : (
                post.userName.charAt(0).toUpperCase()
              )}
            </span>
            <div className="post-card__meta">
              <strong>{post.userName}</strong>
              {post.location && post.location.trim().toLowerCase() !== "unknown" ? <span>{post.location}</span> : null}
            </div>
          </Link>
        ) : (
          <>
            <span className="post-card__avatar">
              {post.authorAvatarUrl ? (
                <img src={post.authorAvatarUrl} alt="" />
              ) : (
                post.userName.charAt(0).toUpperCase()
              )}
            </span>
            <div className="post-card__meta">
              <strong>{post.userName}</strong>
              {post.location && post.location.trim().toLowerCase() !== "unknown" ? <span>{post.location}</span> : null}
            </div>
          </>
        )}
      </header>

      <div
        ref={mediaRef}
        className={`post-card__media${reel ? " post-card__media--reel" : ""}`}
        style={reel ? { aspectRatio: videoAspectRatio || "9 / 16" } : undefined}
        onClick={
          reel
            ? () => {
                if (reelTapTimeoutRef.current) window.clearTimeout(reelTapTimeoutRef.current);
                reelTapTimeoutRef.current = window.setTimeout(() => {
                  reelTapTimeoutRef.current = null;
                  openReelFullscreen();
                }, 220);
              }
            : undefined
        }
        onDoubleClick={
          reel
            ? () => {
                if (reelTapTimeoutRef.current) {
                  window.clearTimeout(reelTapTimeoutRef.current);
                  reelTapTimeoutRef.current = null;
                }
                void likeFromDoubleTap();
              }
            : undefined
        }
      >
        <div className="post-card__media-inner">
          {videoSrc ? (
            <video
              ref={videoRef}
              src={videoSrc}
              poster={poster}
              playsInline
              loop
              muted={muted}
              className="post-card__video"
              onLoadedMetadata={(event) => {
                const { videoWidth, videoHeight } = event.currentTarget;
                if (reel && videoWidth > 0 && videoHeight > 0) {
                  setVideoAspectRatio(`${videoWidth} / ${videoHeight}`);
                }
              }}
            />
          ) : images.length ? (
            <PostMediaCarousel urls={images} />
          ) : (
            <div className="post-card__placeholder">{reel ? "Reel" : "Post"}</div>
          )}
        </div>
        {reel ? <ReelLikeBurst postId={post.id} trigger={likeBurst} /> : null}
      </div>

      <div className="post-card__actions">
        <div className="post-card__actions-left">
          <button
            type="button"
            onClick={() => void toggleLike()}
            disabled={!token || busy}
            aria-pressed={liked}
            aria-label="Like"
          >
            <ReelIcon name="heart" filled={liked} size={25} color={likeColor} />
          </button>
          <button
            type="button"
            onClick={openComments}
            className="post-card__comment-btn"
            aria-label="Comments"
          >
            <ReelIcon name="comment" size={23} color="currentColor" />
            {reel && commentsCount > 0 ? (
              <span className="post-card__action-count">{commentsCount}</span>
            ) : null}
          </button>
          <button type="button" onClick={sharePost} aria-label="Share">
            <ReelIcon name="share" size={22} color="currentColor" />
          </button>
        </div>
        <button
          type="button"
          className="post-card__save-btn"
          aria-label={saved ? "Remove from saved" : "Save"}
          aria-pressed={saved}
          disabled={!token || saveBusy}
          onClick={() => void toggleSave()}
        >
          <ReelIcon name="bookmark" size={22} color={saved ? "#c9ff35" : "currentColor"} />
        </button>
      </div>

      {likes > 0 ? (
        <button type="button" className="post-card__likes" onClick={openLikes}>
          {likes} {likes === 1 ? "like" : "likes"}
        </button>
      ) : null}

      {showMusic ? (
        <p className="post-card__music">
          <span className="post-card__music-icon" aria-hidden>
            ♪
          </span>
          {musicLabel}
        </p>
      ) : null}

      {caption ? (
        <p className="post-card__caption">
          {authorProfilePath ? (
            <Link to={authorProfilePath} className="post-card__caption-user">
              {post.userName}
            </Link>
          ) : (
            <strong>{post.userName}</strong>
          )}{" "}
          {caption}
        </p>
      ) : null}

      {commentsCount > 0 ? (
        <button type="button" className="post-card__view-comments" onClick={openComments}>
          View all {commentsCount} comments
        </button>
      ) : null}

      {commentsOpen ? (
        <CommentPanel
          postId={post.id}
          postUserName={post.userName}
          commentsCount={commentsCount}
          onClose={() => setCommentsOpen(false)}
          onCountChange={broadcastCommentsCount}
        />
      ) : null}

      {likesOpen ? (
        <PostLikesSheet
          postId={post.id}
          likesCount={likes}
          viewerHasLiked={liked}
          onClose={() => setLikesOpen(false)}
        />
      ) : null}

      {shareOpen ? (
        <ForwardMessageModal
          visible={shareOpen}
          title="Share"
          messageBody={buildPostChatMessage(post)}
          extraActionLabel={isReel(post) ? "Add to story" : undefined}
          onExtraAction={
            isReel(post)
              ? async () => {
                  if (!token) {
                    window.alert("Log in to add this drop to your story.");
                    return;
                  }
                  try {
                    await addPostToStory(post, token, user);
                    setShareOpen(false);
                    window.dispatchEvent(new Event("cropvibe:feed-refresh"));
                    window.alert("Added to your story.");
                  } catch (err) {
                    window.alert(err instanceof Error ? err.message : "Could not add to story.");
                  }
                }
              : undefined
          }
          onClose={() => setShareOpen(false)}
          onSent={() => window.alert("Sent.")}
        />
      ) : null}

      {reelViewerOpen && reelList.length ? (
        <ProfileReelViewer
          posts={reelList}
          initialIndex={reelIndex >= 0 ? reelIndex : 0}
          initialCommentsPostId={openCommentsInViewer ? post.id : null}
          onClose={() => {
            setReelViewerOpen(false);
            setOpenCommentsInViewer(false);
          }}
        />
      ) : null}
    </article>
  );
}
