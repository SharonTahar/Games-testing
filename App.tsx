
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { GoogleGenAI, Modality } from "@google/genai";
import { 
  Trophy, 
  RotateCcw, 
  Play, 
  Pause, 
  ChevronUp, 
  ChevronDown, 
  ChevronLeft, 
  ChevronRight,
  Skull,
  Volume2
} from 'lucide-react';

// Game Constants
const GRID_SIZE = 20;
const INITIAL_SNAKE = [
  { x: 10, y: 10 },
  { x: 10, y: 11 },
  { x: 10, y: 12 },
];
const INITIAL_DIRECTION = 'UP';
const BASE_SPEED = 150;
const SPEED_INCREMENT = 2;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

type Point = { x: number; y: number };
type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

// Audio Helpers
function decode(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

const App: React.FC = () => {
  // Game State
  const [snake, setSnake] = useState<Point[]>(INITIAL_SNAKE);
  const [food, setFood] = useState<Point>({ x: 5, y: 5 });
  const [currentLetter, setCurrentLetter] = useState<string>("G");
  const [direction, setDirection] = useState<Direction>(INITIAL_DIRECTION);
  const [isGameOver, setIsGameOver] = useState(false);
  const [isPaused, setIsPaused] = useState(true);
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [roastMessage, setRoastMessage] = useState<string>("");
  const [isLoadingRoast, setIsLoadingRoast] = useState(false);

  const gameLoopRef = useRef<number | null>(null);
  const directionRef = useRef<Direction>(INITIAL_DIRECTION);
  const audioContextRef = useRef<AudioContext | null>(null);

  // Initialize Audio Context on first interaction
  const initAudio = () => {
    if (!audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    if (audioContextRef.current.state === 'suspended') {
      audioContextRef.current.resume();
    }
  };

  // Initialize High Score
  useEffect(() => {
    const saved = localStorage.getItem('snake-high-score');
    if (saved) setHighScore(parseInt(saved, 10));
  }, []);

  // Gemini TTS: Speak the letter
  const playLetterSound = async (letter: string) => {
    try {
      initAudio();
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ parts: [{ text: `Say the letter: ${letter}` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio && audioContextRef.current) {
        const audioBuffer = await decodeAudioData(
          decode(base64Audio),
          audioContextRef.current,
          24000,
          1,
        );
        const source = audioContextRef.current.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(audioContextRef.current.destination);
        source.start();
      }
    } catch (error) {
      console.error("Failed to play letter sound:", error);
    }
  };

  // Gemini Integration for Game Over Roast
  const fetchRoast = async (finalScore: number) => {
    setIsLoadingRoast(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `The player just lost a game of Snake with a score of ${finalScore}. 
        Write a very short, witty, and slightly savage roast about their performance. 
        Keep it under 15 words. Be creative.`,
      });
      setRoastMessage(response.text || "Ouch. Try harder next time.");
    } catch (error) {
      console.error("Failed to fetch roast:", error);
      setRoastMessage("Even the AI is speechless at how bad that was.");
    } finally {
      setIsLoadingRoast(false);
    }
  };

  const getRandomLetter = () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)];

  const generateFood = useCallback((currentSnake: Point[]): Point => {
    let newFood;
    while (true) {
      newFood = {
        x: Math.floor(Math.random() * GRID_SIZE),
        y: Math.floor(Math.random() * GRID_SIZE),
      };
      const onSnake = currentSnake.some(segment => segment.x === newFood!.x && segment.y === newFood!.y);
      if (!onSnake) break;
    }
    return newFood;
  }, []);

  const moveSnake = useCallback(() => {
    if (isGameOver || isPaused) return;

    setSnake(prevSnake => {
      const head = prevSnake[0];
      const newHead = { ...head };

      switch (directionRef.current) {
        case 'UP': newHead.y -= 1; break;
        case 'DOWN': newHead.y += 1; break;
        case 'LEFT': newHead.x -= 1; break;
        case 'RIGHT': newHead.x += 1; break;
      }

      // Wall Collision
      if (
        newHead.x < 0 || 
        newHead.x >= GRID_SIZE || 
        newHead.y < 0 || 
        newHead.y >= GRID_SIZE
      ) {
        handleGameOver();
        return prevSnake;
      }

      // Self Collision
      if (prevSnake.some(segment => segment.x === newHead.x && segment.y === newHead.y)) {
        handleGameOver();
        return prevSnake;
      }

      const newSnake = [newHead, ...prevSnake];

      // Food Collision
      if (newHead.x === food.x && newHead.y === food.y) {
        // Play the sound of the letter being eaten
        playLetterSound(currentLetter);
        
        setScore(s => {
          const newScore = s + 10;
          if (newScore > highScore) {
            setHighScore(newScore);
            localStorage.setItem('snake-high-score', newScore.toString());
          }
          return newScore;
        });
        setFood(generateFood(newSnake));
        setCurrentLetter(getRandomLetter());
      } else {
        newSnake.pop();
      }

      return newSnake;
    });
  }, [food, isGameOver, isPaused, highScore, generateFood, currentLetter]);

  const handleGameOver = () => {
    setIsGameOver(true);
    setIsPaused(true);
    fetchRoast(score);
  };

  const resetGame = () => {
    initAudio();
    setSnake(INITIAL_SNAKE);
    setDirection(INITIAL_DIRECTION);
    directionRef.current = INITIAL_DIRECTION;
    setScore(0);
    setIsGameOver(false);
    setIsPaused(false);
    setRoastMessage("");
    const initialFood = generateFood(INITIAL_SNAKE);
    setFood(initialFood);
    setCurrentLetter(getRandomLetter());
  };

  // Keyboard Controls
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      initAudio();
      switch (e.key) {
        case 'ArrowUp': case 'w': case 'W':
          if (directionRef.current !== 'DOWN') directionRef.current = 'UP';
          break;
        case 'ArrowDown': case 's': case 'S':
          if (directionRef.current !== 'UP') directionRef.current = 'DOWN';
          break;
        case 'ArrowLeft': case 'a': case 'A':
          if (directionRef.current !== 'RIGHT') directionRef.current = 'LEFT';
          break;
        case 'ArrowRight': case 'd': case 'D':
          if (directionRef.current !== 'LEFT') directionRef.current = 'RIGHT';
          break;
        case ' ':
          setIsPaused(p => !p);
          break;
      }
      setDirection(directionRef.current);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Game Loop
  useEffect(() => {
    const currentSpeed = Math.max(50, BASE_SPEED - (Math.floor(score / 50) * SPEED_INCREMENT));
    if (!isPaused && !isGameOver) {
      gameLoopRef.current = window.setInterval(moveSnake, currentSpeed);
    }
    return () => {
      if (gameLoopRef.current) clearInterval(gameLoopRef.current);
    };
  }, [moveSnake, isPaused, isGameOver, score]);

  const ControlButton = ({ dir, icon: Icon }: { dir: Direction, icon: any }) => (
    <button 
      onClick={() => {
        initAudio();
        if (dir === 'UP' && directionRef.current !== 'DOWN') directionRef.current = 'UP';
        if (dir === 'DOWN' && directionRef.current !== 'UP') directionRef.current = 'DOWN';
        if (dir === 'LEFT' && directionRef.current !== 'RIGHT') directionRef.current = 'LEFT';
        if (dir === 'RIGHT' && directionRef.current !== 'LEFT') directionRef.current = 'RIGHT';
        setDirection(directionRef.current);
      }}
      className="p-4 bg-gray-800 rounded-xl active:bg-indigo-600 transition-colors border border-gray-700 shadow-lg"
    >
      <Icon className="w-6 h-6 text-white" />
    </button>
  );

  return (
    <div className="min-h-screen bg-[#050505] text-gray-100 flex flex-col items-center justify-center p-4 font-sans selection:bg-indigo-500/30">
      
      {/* Header UI */}
      <div className="w-full max-w-md flex justify-between items-center mb-6">
        <div className="flex flex-col">
          <h1 className="text-3xl font-black italic tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-cyan-400">
            NEON SNAKE
          </h1>
          <div className="flex items-center gap-2 text-xs font-mono text-gray-500 uppercase tracking-widest">
            <Trophy className="w-3 h-3" />
            High Score: {highScore}
          </div>
        </div>
        <div className="bg-gray-900 px-4 py-2 rounded-2xl border border-gray-800 shadow-inner flex flex-col items-center min-w-[80px]">
          <span className="text-[10px] uppercase font-bold text-gray-500">Score</span>
          <span className="text-2xl font-black font-mono text-white leading-none">{score}</span>
        </div>
      </div>

      {/* Main Game Board Container */}
      <div className="relative group">
        {/* Glow Effect */}
        <div className="absolute -inset-1 bg-gradient-to-r from-emerald-600 to-cyan-600 rounded-lg blur opacity-25 group-hover:opacity-40 transition duration-1000"></div>
        
        <div 
          className="relative grid bg-[#0a0a0a] border-2 border-gray-800 rounded-lg overflow-hidden shadow-2xl"
          style={{ 
            gridTemplateColumns: `repeat(${GRID_SIZE}, 1fr)`,
            width: 'min(90vw, 400px)',
            height: 'min(90vw, 400px)',
          }}
        >
          {/* Render Grid Cells */}
          {Array.from({ length: GRID_SIZE * GRID_SIZE }).map((_, i) => {
            const x = i % GRID_SIZE;
            const y = Math.floor(i / GRID_SIZE);
            const isSnakeHead = snake[0].x === x && snake[0].y === y;
            const isSnakeBody = snake.slice(1).some(s => s.x === x && s.y === y);
            const isFood = food.x === x && food.y === y;

            return (
              <div 
                key={i} 
                className={`w-full h-full flex items-center justify-center transition-all duration-150 ${
                  isSnakeHead ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)] z-10 scale-110 rounded-sm' : 
                  isSnakeBody ? 'bg-emerald-600/60 rounded-sm scale-95' : 
                  isFood ? 'bg-transparent overflow-visible z-20' : 
                  'border-[0.5px] border-white/[0.02]'
                }`}
              >
                {isFood && (
                  <span className="text-rose-500 font-black font-mono text-lg animate-pulse drop-shadow-[0_0_8px_rgba(244,63,94,0.9)] scale-125 select-none relative">
                    {currentLetter}
                    <Volume2 className="absolute -top-3 -right-3 w-3 h-3 text-rose-400/50" />
                  </span>
                )}
              </div>
            );
          })}

          {/* Overlays */}
          {isGameOver && (
            <div className="absolute inset-0 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center animate-in fade-in duration-500 z-30">
              <Skull className="w-16 h-16 text-rose-500 mb-4 animate-bounce" />
              <h2 className="text-3xl font-black text-white mb-2 uppercase italic tracking-tighter">Wasted</h2>
              
              <div className="mb-6 h-12 flex items-center justify-center">
                {isLoadingRoast ? (
                  <div className="flex gap-1">
                    <div className="w-2 h-2 bg-indigo-500 rounded-full animate-bounce"></div>
                    <div className="w-2 h-2 bg-indigo-500 rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                    <div className="w-2 h-2 bg-indigo-500 rounded-full animate-bounce [animation-delay:-0.3s]"></div>
                  </div>
                ) : (
                  <p className="text-gray-300 italic text-sm leading-tight max-w-[200px]">
                    "{roastMessage}"
                  </p>
                )}
              </div>

              <button 
                onClick={resetGame}
                className="group flex items-center gap-2 px-8 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-full transition-all hover:scale-105 active:scale-95 shadow-lg shadow-indigo-500/30"
              >
                <RotateCcw className="w-5 h-5 group-hover:rotate-180 transition-transform duration-500" />
                TRY AGAIN
              </button>
            </div>
          )}

          {isPaused && !isGameOver && (
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-30">
              <button 
                onClick={() => {
                  initAudio();
                  setIsPaused(false);
                }}
                className="w-20 h-20 bg-white/10 hover:bg-white/20 border border-white/20 rounded-full flex items-center justify-center backdrop-blur-md transition-all group active:scale-90"
              >
                <Play className="w-10 h-10 text-white fill-current group-hover:scale-110 transition-transform" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Controls & Footer */}
      <div className="mt-8 flex flex-col items-center gap-6 w-full max-w-md">
        {/* Mobile D-Pad Controls */}
        <div className="grid grid-cols-3 gap-2">
          <div />
          <ControlButton dir="UP" icon={ChevronUp} />
          <div />
          <ControlButton dir="LEFT" icon={ChevronLeft} />
          <div className="flex items-center justify-center">
             <button 
              onClick={() => {
                initAudio();
                setIsPaused(p => !p);
              }}
              className="p-4 rounded-xl bg-gray-900 border border-gray-800 text-gray-400 hover:text-white"
            >
              {isPaused ? <Play className="w-6 h-6 fill-current" /> : <Pause className="w-6 h-6 fill-current" />}
            </button>
          </div>
          <ControlButton dir="RIGHT" icon={ChevronRight} />
          <div />
          <ControlButton dir="DOWN" icon={ChevronDown} />
          <div />
        </div>

        <div className="text-[10px] text-gray-600 font-mono uppercase tracking-[0.2em] flex items-center gap-4">
          <span>Arrows or WASD to Move</span>
          <span className="w-1 h-1 bg-gray-800 rounded-full"></span>
          <span>Space to Pause</span>
        </div>
      </div>
    </div>
  );
};

export default App;
