import React, { useEffect, useRef, useState } from 'react';
import { Camera, Play, Square, RotateCcw, Video, Activity, Target, Zap, ShieldCheck, RefreshCcw } from 'lucide-react';
import { calculateFrameScore, generateFeedback } from './utils';

// Declare globals for MediaPipe Scripts included in index.html
declare global {
  interface Window {
    Pose: any;
    Camera: any;
    drawConnectors: any;
    drawLandmarks: any;
    POSE_CONNECTIONS: any;
  }
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  
  const [isRecording, setIsRecording] = useState(false);
  const [currentScore, setCurrentScore] = useState(0);
  const [averageScore, setAverageScore] = useState<number | null>(null);
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const [isMediaPipeReady, setIsMediaPipeReady] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  
  // Refs to bypass closure limits inside MediaPipe callbacks
  const isRecordingRef = useRef(false);
  const scoresRef = useRef<number[]>([]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const poseRef = useRef<any>(null);
  const requestAnimationFrameRef = useRef<number | null>(null);

  useEffect(() => {
    // We poll until window.Pose is available (loaded via CDN)
    const checkMediaPipe = setInterval(() => {
      if (window.Pose && window.drawConnectors) {
        setIsMediaPipeReady(true);
        clearInterval(checkMediaPipe);
        initMediaPipe();
      }
    }, 100);

    return () => {
      clearInterval(checkMediaPipe);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
      if (requestAnimationFrameRef.current) {
        cancelAnimationFrame(requestAnimationFrameRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initMediaPipe = async () => {
    if (!videoRef.current || !canvasRef.current) return;

    if (!poseRef.current) {
      const pose = new window.Pose({
        locateFile: (file: string) => {
          return `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`;
        }
      });

      pose.setOptions({
        modelComplexity: 1,
        smoothLandmarks: true,
        enableSegmentation: false,
        smoothSegmentation: false,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5
      });

      pose.onResults(onResults);
      poseRef.current = pose;
    }

    await startNativeCamera(facingMode);
  };

  const startNativeCamera = async (mode: 'user' | 'environment') => {
    setCameraError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
      if (requestAnimationFrameRef.current) {
        cancelAnimationFrame(requestAnimationFrameRef.current);
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: mode
        }
      });
      
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play();
          
          let isProcessing = false;
          const processVideo = async () => {
            if (videoRef.current && videoRef.current.readyState >= 2 && !isProcessing) {
              isProcessing = true;
              try {
                if (poseRef.current) {
                  await poseRef.current.send({ image: videoRef.current });
                }
              } catch (e) {
                console.error(e);
              }
              isProcessing = false;
            }
            requestAnimationFrameRef.current = window.requestAnimationFrame(processVideo);
          };
          requestAnimationFrameRef.current = window.requestAnimationFrame(processVideo);
        };
      }
    } catch (err: any) {
      console.error("Camera error:", err);
      // Auto-fallback to user camera if environment camera fails
      if (mode === 'environment') {
         console.warn("Environment camera failed, falling back to user camera...");
         setFacingMode('user');
         startNativeCamera('user');
      } else {
         setCameraError(err.message || "无法访问摄像头，请检查浏览器权限");
      }
    }
  };

  const toggleCamera = () => {
    const newMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(newMode);
    startNativeCamera(newMode);
  };

  const onResults = (results: any) => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    
    // Automatically match canvas dimensions to the actual video source dimensions (allows for portrait mobile scaling)
    if (video.videoWidth > 0 && (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight)) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Draw the raw camera image to our canvas
    ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height);

    // Draw Pose landmarks if found
    if (results.poseLandmarks) {
      window.drawConnectors(ctx, results.poseLandmarks, window.POSE_CONNECTIONS, {
        color: '#00FF00', 
        lineWidth: 4
      });
      window.drawLandmarks(ctx, results.poseLandmarks, {
        color: '#FF0000', 
        lineWidth: 2, 
        radius: 4
      });
                           
      // Scoring if active
      if (isRecordingRef.current) {
        const frameScore = calculateFrameScore(results.poseLandmarks);
        scoresRef.current.push(frameScore);
        setCurrentScore(frameScore);
      }
    } else {
      // If no pose found during recording, push 0 or penalize
      if (isRecordingRef.current) {
        scoresRef.current.push(0);
        setCurrentScore(0);
      }
    }
    
    ctx.restore();
  };

  const startRecording = () => {
    setIsRecording(true);
    isRecordingRef.current = true;
    setAverageScore(null);
    setRecordedVideoUrl(null);
    scoresRef.current = [];
    chunksRef.current = [];

    const canvas = canvasRef.current;
    if (canvas) {
      // Capture the canvas stream at 30 fps
      const stream = canvas.captureStream(30);
      const mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9' });
      
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };
      
      mediaRecorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        setRecordedVideoUrl(url);
      };
      
      mediaRecorder.start();
      mediaRecorderRef.current = mediaRecorder;
    }
  };

  const stopRecording = () => {
    setIsRecording(false);
    isRecordingRef.current = false;
    
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    
    // Calculate final average score
    const finalScores = scoresRef.current;
    if (finalScores.length > 0) {
      const avg = finalScores.reduce((a, b) => a + b, 0) / finalScores.length;
      setAverageScore(Math.round(avg));
    } else {
      setAverageScore(0);
    }
  };

  const reset = () => {
    setRecordedVideoUrl(null);
    setAverageScore(null);
    setCurrentScore(0);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans text-slate-900 select-none">
      {/* Header */}
      <header className="h-16 bg-blue-700 flex items-center justify-between px-6 shadow-md shrink-0 sticky top-0 z-10">
        <div className="flex items-center space-x-4">
          <div className="w-10 h-10 bg-white/20 rounded-lg flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-white rounded-full flex items-center justify-center">
              <div className="w-2 h-2 bg-white rounded-full"></div>
            </div>
          </div>
          <h1 className="text-white text-[15px] sm:text-xl font-bold tracking-tight truncate">
            啦啦操右脚主力腿立转动作评分系统
          </h1>
        </div>
        
        <div className="flex items-center space-x-4">
          {isMediaPipeReady ? (
            <div className="bg-green-400/20 px-3 py-1 rounded-full border border-green-400/30 flex items-center space-x-2">
              <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
              <span className="text-green-100 text-[10px] sm:text-xs font-medium uppercase whitespace-nowrap">MediaPipe Pose 实时监控中</span>
            </div>
          ) : (
            <div className="bg-yellow-400/20 px-3 py-1 rounded-full border border-yellow-400/30 flex items-center space-x-2">
              <div className="w-2 h-2 rounded-full border-2 border-yellow-400 border-t-transparent animate-spin"></div>
              <span className="text-yellow-100 text-[10px] sm:text-xs font-medium whitespace-nowrap">正在加载 AI 引擎...</span>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 flex flex-col lg:flex-row overflow-hidden p-4 md:p-6 gap-6 max-w-7xl mx-auto w-full">
        
        {/* Left Column: Camera / Canvas Output & Core Observation Points */}
        <div className="flex-[3] flex flex-col gap-6 overflow-y-auto pr-1 pb-2 scrollbar-hide">
          <div className="bg-slate-900 rounded-2xl shadow-2xl border-4 border-slate-800 overflow-hidden relative aspect-video flex-shrink-0 group w-full">
            {/* Hidden raw video element */}
            <video ref={videoRef} className="hidden" playsInline muted autoPlay></video>
            
            {/* The primary rendering canvas */}
            <canvas 
              ref={canvasRef} 
              width={1280} 
              height={720} 
              className={`w-full h-full object-cover bg-gray-900 ${recordedVideoUrl ? 'hidden' : 'block'}`}
            ></canvas>
            
            {/* Playback video overlay */}
            {recordedVideoUrl && (
              <video 
                src={recordedVideoUrl} 
                controls 
                autoPlay
                className="w-full h-full object-cover bg-black"
              />
            )}
            
            {/* Central overlay when idle before AI is ready */}
            {!isMediaPipeReady && !recordedVideoUrl && !cameraError && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm text-white flex-col gap-3">
                <Camera className="w-10 h-10 animate-bounce opacity-80" />
                <p className="font-medium">初始化摄像头及人体识别模型中...</p>
                <p className="text-xs text-gray-400">请允许浏览器访问摄像头</p>
              </div>
            )}
            
            {cameraError && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/80 backdrop-blur-sm text-white flex-col gap-3 px-6 text-center z-20">
                <div className="w-12 h-12 bg-red-500/20 rounded-full flex items-center justify-center mb-2">
                  <Camera className="w-6 h-6 text-red-400" />
                </div>
                <p className="font-bold text-red-400">{cameraError}</p>
                <p className="text-xs text-gray-400">请检查设备是否连接摄像头，并确认系统权限已开放。</p>
                <button onClick={() => startNativeCamera(facingMode)} className="mt-4 bg-white/10 hover:bg-white/20 border border-white/20 px-6 py-2 rounded-full text-sm transition-colors">
                  重新检测
                </button>
              </div>
            )}
            
            {/* Camera Switch Toggle */}
            {isMediaPipeReady && !recordedVideoUrl && !isRecording && (
              <button 
                onClick={toggleCamera}
                className="absolute top-4 left-4 bg-black/40 hover:bg-black/60 backdrop-blur-md px-4 py-2 rounded-full border border-white/20 flex items-center gap-2 text-white text-sm font-medium transition-colors z-20"
              >
                <RefreshCcw className="w-4 h-4" />
                <span>切至{facingMode === 'environment' ? '前置' : '后置'}镜头</span>
              </button>
            )}

            {/* Floating Live Score Widget */}
            {isRecording && (
              <div className="absolute top-4 right-4 bg-white/90 backdrop-blur-md px-5 py-3 rounded-xl shadow-lg border border-slate-100 select-none">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1 text-center">实时得分</div>
                <div className={`text-4xl font-black tracking-tighter text-center transition-colors duration-200 ${
                  currentScore >= 90 ? 'text-green-600' :
                  currentScore >= 80 ? 'text-blue-600' :
                  currentScore >= 60 ? 'text-amber-500' : 'text-red-600'
                }`}>
                  {currentScore}
                </div>
              </div>
            )}
            
            {/* Recording Indicator */}
            {isRecording && (
              <div className="absolute top-4 left-4 bg-black/40 backdrop-blur-md border border-white/10 px-4 py-2 rounded-lg z-20">
                <div className="text-white/60 text-[10px] uppercase tracking-wider">当前状态</div>
                <div className="text-white font-bold flex items-center gap-2">
                  <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse"></div>
                  正在连贯分析中...
                </div>
              </div>
            )}
            
            {/* Action Call to Actions inside the relative container */}
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex space-x-4 w-11/12 max-w-sm mx-auto justify-center">
              {!isRecording && !recordedVideoUrl && (
                <button 
                  onClick={startRecording} 
                  disabled={!isMediaPipeReady}
                  className="bg-blue-600 disabled:bg-slate-400 hover:bg-blue-700 text-white px-8 py-3 sm:py-4 rounded-full font-bold shadow-lg flex items-center space-x-2 transition-all transform hover:scale-105 active:scale-95 w-full justify-center"
                >
                  <Video className="w-5 h-5 sm:w-6 sm:h-6" />
                  <span className="text-sm sm:text-base">{isMediaPipeReady ? "开始录制并分析" : "引擎准备中..."}</span>
                </button>
              )}
              
              {isRecording && (
                <button 
                  onClick={stopRecording} 
                  className="bg-red-500 hover:bg-red-600 text-white px-8 py-3 sm:py-4 rounded-full font-bold shadow-lg flex items-center space-x-2 transition-all transform hover:scale-105 active:scale-95 w-full justify-center"
                >
                  <Square className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
                  <span className="text-sm sm:text-base">结束分析</span>
                </button>
              )}
              
              {recordedVideoUrl && (
                <button 
                  onClick={reset} 
                  className="bg-slate-700 hover:bg-slate-800 text-white px-8 py-3 sm:py-4 rounded-full font-bold shadow-lg flex items-center space-x-2 transition-all transform hover:scale-105 active:scale-95 w-full justify-center"
                >
                  <RotateCcw className="w-5 h-5 sm:w-6 sm:h-6" />
                  <span className="text-sm sm:text-base">重新测试</span>
                </button>
              )}
            </div>
          </div>

          {/* Core Observation Points moved here, redesigned to fill horizontally */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 flex flex-col space-y-4 shrink-0">
            <h3 className="text-slate-900 font-bold border-b border-slate-100 pb-3 text-base flex items-center gap-2">
              <Target className="w-5 h-5 text-blue-600" />
              本动作核心考察点
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="flex flex-col space-y-2 p-4 bg-slate-50 rounded-xl border border-slate-100">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <Zap className="w-4 h-4 text-amber-500" />
                  <span>右腿直立轴心</span>
                </div>
                <div className="text-xs text-slate-500 leading-relaxed">全程以右脚前脚掌为唯一支点，脚跟离地。右脚支撑，膝盖必须全程伸直不可弯曲，确保旋转的物理轴心稳定。</div>
              </div>
              <div className="flex flex-col space-y-2 p-4 bg-slate-50 rounded-xl border border-slate-100">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <ShieldCheck className="w-4 h-4 text-green-500" />
                  <span>核心稳定收紧</span>
                </div>
                <div className="text-xs text-slate-500 leading-relaxed">核心带动旋转，而非单纯下肢甩动。上背收紧，身体保持垂直不可倒伏。头部需保持“留头甩头”的专业姿态。</div>
              </div>
              <div className="flex flex-col space-y-2 p-4 bg-slate-50 rounded-xl border border-slate-100">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <Activity className="w-4 h-4 text-blue-500" />
                  <span>双腿严密闭合</span>
                </div>
                <div className="text-xs text-slate-500 leading-relaxed">左脚迅速收紧贴到右脚脚踝处，旋转中双腿死死并拢不可分开。落地时双脚平稳站立定型2秒。</div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Analysis Sidebar */}
        <div className="flex-[1.2] w-full lg:w-96 flex flex-col gap-6 shrink-0 h-full overflow-y-auto pb-2 scrollbar-hide">
          
          {/* Dynamic Feedback or Empty State Panel */}
          {averageScore !== null ? (
            <FeedbackPanel score={averageScore} />
          ) : (
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8 flex flex-col items-center justify-center text-center text-slate-500 shrink-0">
              <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-6 border border-slate-100 relative">
                <Play className="w-6 h-6 text-slate-400 ml-1" />
                {isRecording && (
                  <span className="absolute max-w-[200%] w-[150%] h-[150%] border-2 border-green-400 rounded-full animate-ping opacity-20"></span>
                )}
              </div>
              <h3 className="text-lg font-bold text-slate-900 mb-2">等待动作录制</h3>
              <p className="text-sm text-slate-500 leading-relaxed max-w-[260px]">
                {isRecording 
                  ? "正在对您的姿态进行实时骨骼映射和物理角度评估，请尽力完成动作..." 
                  : "点击开始，完成啦啦操立转，系统在此生成雷达诊断。"}
              </p>
            </div>
          )}
          
          {/* Detailed Advice Panel */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 flex-1 flex flex-col">
            <h3 className="text-slate-900 font-bold border-b border-slate-100 pb-3 text-sm flex items-center gap-2 mb-4 shrink-0">
              <Activity className="w-4 h-4 text-blue-600" />
              智能分析与改进建议
            </h3>
            {averageScore !== null ? (
              <div className="text-sm text-slate-700 leading-relaxed space-y-4">
                {generateFeedback(averageScore).message.split('\n').map((para, i) => (
                  para.trim() ? <p key={i}>{para}</p> : null
                ))}
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-slate-400 text-sm p-4 text-center">
                 <Video className="w-8 h-8 text-slate-200 mb-3" />
                 完成录制后，系统将结合您的实际骨骼运动轨迹，为您生成数百字量身定制的改进建议与接下来的训练计划。
              </div>
            )}
          </div>

        </div>
      </main>
    </div>
  );
}

// Sub-component for clean organization
function FeedbackPanel({ score }: { score: number }) {
  const feedback = generateFeedback(score);
  
  // Mapping the feedback colors to the design's tailored blues/greens etc.
  const isExcellent = score >= 90;
  const isGood = score >= 80 && score < 90;
  const isPass = score >= 60 && score < 80;
  
  let scoreColorClass = "text-red-600";
  let badgeClasses = "bg-red-100 text-red-700";
  
  if (isExcellent) {
    scoreColorClass = "text-green-600";
    badgeClasses = "bg-green-100 text-green-700";
  } else if (isGood) {
    scoreColorClass = "text-blue-600";
    badgeClasses = "bg-blue-100 text-blue-700";
  } else if (isPass) {
    scoreColorClass = "text-amber-500";
    badgeClasses = "bg-amber-100 text-amber-700";
  }
  
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 flex flex-col items-center justify-center space-y-2 relative overflow-hidden transition-all duration-500 transform animate-in zoom-in-95">
      <div className="text-slate-400 text-sm font-medium">评估得分</div>
      <div className={`text-7xl font-black tracking-tighter ${scoreColorClass}`}>
        {score}
      </div>
      <div className={`px-4 py-1 rounded-md text-xs font-bold ${badgeClasses}`}>
        {feedback.level}
      </div>
    </div>
  );
}

