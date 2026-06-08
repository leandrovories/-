export function calculateAngle(a: {x: number, y: number}, b: {x: number, y: number}, c: {x: number, y: number}) {
  const radians = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let angle = Math.abs((radians * 180.0) / Math.PI);
  if (angle > 180.0) {
    angle = 360 - angle;
  }
  return angle;
}

export function calculateFrameScore(landmarks: any[]) {
  if (!landmarks || landmarks.length === 0) return 0;
  
  let frameScore = 0;
  let excellentCriteriaMet = 0; // count how many criteria are met excellently
  
  // Visibility Check (Check if full body is generally visible)
  const keyJoints = [
    landmarks[0], // nose
    landmarks[11], landmarks[12], // shoulders
    landmarks[23], landmarks[24], // hips
    landmarks[25], landmarks[26], // knees
    landmarks[27], landmarks[28], // ankles
  ];
  
  const minVisibility = 0.6; // Strict visibility threshold
  let missingKeyJoints = false;
  for (const joint of keyJoints) {
    if (!joint || joint.visibility < minVisibility) {
      missingKeyJoints = true;
      break;
    }
  }

  // 1. Right Knee straightness (0-30 points) - Critical for right foot pivot
  // Using landmarks: 24 (right hip), 26 (right knee), 28 (right ankle)
  const rightHip = landmarks[24];
  const rightKnee = landmarks[26];
  const rightAnkle = landmarks[28];
  
  let kneeScore = 0;
  if (rightHip && rightKnee && rightAnkle && rightKnee.visibility > minVisibility && rightAnkle.visibility > minVisibility) {
    const rightKneeAngle = calculateAngle(rightHip, rightKnee, rightAnkle);
    if (rightKneeAngle > 170) {
      kneeScore = 30;
      excellentCriteriaMet++;
    }
    else if (rightKneeAngle > 155) kneeScore = 20;
    else if (rightKneeAngle > 135) kneeScore = 10;
  }
  frameScore += kneeScore;

  // 2. Posture upright (0-30 points)
  // Using landmarks: 11 (left shoulder), 12 (right shoulder), 23 (left hip), 24 (right hip)
  const rightShoulder = landmarks[12];
  const leftShoulder = landmarks[11];
  const leftHip = landmarks[23];
  
  let postureScore = 0;
  if (rightShoulder && leftShoulder && rightHip && leftHip && rightShoulder.visibility > minVisibility && rightHip.visibility > minVisibility) {
    const shoulderLevel = Math.abs(rightShoulder.y - leftShoulder.y);
    const hipLevel = Math.abs(rightHip.y - leftHip.y);
    postureScore = Math.max(0, 30 - ((shoulderLevel + hipLevel) * 200));
    // Require very low inclination for excellent posture
    if (postureScore > 24) {
      excellentCriteriaMet++;
    }
  }
  frameScore += postureScore;

  // 3. Feet proximity (0-20 points) - Left foot should be close to right foot
  // Using landmarks: 27 (left ankle), 28 (right ankle)
  const leftAnkle = landmarks[27];
  let feetScore = 0;
  if (leftAnkle && rightAnkle && leftAnkle.visibility > minVisibility && rightAnkle.visibility > minVisibility) {
    const feetDist = Math.hypot(leftAnkle.x - rightAnkle.x, leftAnkle.y - rightAnkle.y);
    feetScore = Math.max(0, 20 - (feetDist * 150)); 
    // Require feet to be very close
    if (feetScore > 16) {
      excellentCriteriaMet++;
    }
  }
  frameScore += feetScore;

  // 4. Head position / visibility (0-20 points)
  // Using landmarks: 0 (nose)
  const nose = landmarks[0];
  let headScore = 0;
  if (nose && nose.visibility > minVisibility) {
    headScore = 20;
    excellentCriteriaMet++;
  }
  frameScore += headScore;

  let finalScore = Math.round(frameScore);

  // Apply caps based on strict rules:
  if (missingKeyJoints) {
    finalScore = Math.min(finalScore, 70); // Full body not visible
  }
  if (excellentCriteriaMet < 4) {
    finalScore = Math.min(finalScore, 89); // Need all 4 for 90+
  }

  // Apply floor scores based on user feedback to prevent overly low scores:
  finalScore = Math.max(60, finalScore); // Never below 60
  
  if (excellentCriteriaMet >= 1) {
    finalScore = Math.max(70, finalScore); // At least 1 standard -> 70+
  }
  
  if (excellentCriteriaMet >= 2) {
    finalScore = Math.max(80, finalScore); // At least 2 standards -> 80+
  }

  return Math.min(100, Math.max(0, finalScore));
}

export function generateFeedback(score: number) {
  if (score >= 90) {
    return {
      level: "优秀",
      message: "太棒了！你的动作非常标准，完美掌握了啦啦操立转的核心技巧！\n\n【动作亮点】\n你的主力腿（右腿）在整个旋转过程中保持了极其出色的伸直状态，为身体提供了非常稳定的旋转轴心。同时，上肢收紧，身体重心保持垂直，没有出现任何影响美感的倒伏或倾斜。\n\n【进阶建议】\n你已经具备了极好的基础，接下来的训练中，可以尝试提高旋转的初速度，并在“留头甩头”的环节做得更加迅速干脆。此外，收尾落地时可以进一步控制呼吸，让姿态更显轻盈和笃定，以展示更强的舞台表现力！",
      color: "text-green-600",
      bgColor: "bg-green-50",
      borderColor: "border-green-200"
    };
  } else if (score >= 80) {
    return {
      level: "良好",
      message: "做得很不错！动作基本框架已经到位，整体的发力感觉也找得比较准确。\n\n【观察反馈】\n在旋转过程中，你基本上能控制住身体的直立状态，但有时左右腿靠拢的速度还不够快，或者主力腿会有极其轻微的弯曲，导致旋转偶尔不够流畅。\n\n【改进建议】\n1. 进一步加强核心力量。立转不仅靠腿，更需要腰腹收紧来稳定躯干。\n2. 启动时，左脚要以更快的速度迅速发力并贴近右脚脚踝，双腿夹紧，这样你的旋转半径会更小，转速也会更快更稳。",
      color: "text-blue-600",
      bgColor: "bg-blue-50",
      borderColor: "border-blue-200"
    };
  } else if (score >= 60) {
    return {
      level: "及格",
      message: "基本完成了整个立转动作，但还有比较大的提升空间。\n\n【主要问题】\n系统检测到你在旋转时，主力腿（右侧膝盖）出现了较为明显的弯曲，这直接破坏了立转的“轴心”。此外，身体可能出现了轻微的倾斜，导致重心不稳。\n\n【训练指南】\n1. 建议退回基础练习：先对着镜子做原地的单腿提踵（点地）练习，强迫自己记住右腿膝盖锁死、向上拔高的感觉。\n2. 练习双腿并拢的肌肉记忆：在静止站立状态下，反复练习左脚快速收回贴紧右脚的动作，直到形成条件反射。只有立得住，才能转得稳。",
      color: "text-yellow-600",
      bgColor: "bg-yellow-50",
      borderColor: "border-yellow-200"
    };
  } else {
    return {
      level: "不及格",
      message: "还需要多加练习！动作的基本形态还不够准确，暂未达到立转的技术要求。\n\n【严重失误】\n系统检测到以下关键问题：1. 右膝盖严重弯曲，未形成有效的直立轴心；2. 身体发生明显倾斜或摇晃；3. 未能保持仅以前脚掌为支点进行旋转。\n\n【零基础重建计划】\n1. 靠墙站立：感受后背、臀部、脚跟贴紧墙面，找准上体直立立腰的感觉。\n2. 芭蕾基础把杆练习：双手扶把杆，进行右脚的半脚尖站立训练，强化踝关节力量和腿部直立感。\n3. 先不要盲目追求旋转的圈数，哪怕只转1/4圈，也必须保证主力腿绝对伸直，左腿快速并拢。质量永远大于圈数！",
      color: "text-red-600",
      bgColor: "bg-red-50",
      borderColor: "border-red-200"
    };
  }
}
