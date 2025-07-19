import { useState, useMemo, useRef, useEffect } from 'react';
import { Card, CardBody } from '@heroui/card';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Project, LUTPhaseType, DriverICConfig } from '@/types';
import { SSD1677_CONFIG } from '@/config/drivers';

interface WaveformEditorProps {
  project: Project;
  onCodeGenerate: (code: string) => void;
}

// LUT转换类型定义 - 根据实际的墨水屏转换模式
type LUTTransitionType = '1->1' | '0->1' | '1->0' | '0->0';

// 单个相位配置
interface PhaseConfig {
  id: number;
  name: string;
  type: LUTPhaseType;
  frameCount: number;
}

// Stage配置 (可选的两阶段模式)
interface StageConfig {
  id: number;
  name: string;
  phases: PhaseConfig[];
  repeat: number; // 重复次数
}

// Group配置
interface GroupConfig {
  id: number;
  name: string;
  hasTwoStages: boolean; // 是否启用双阶段模式
  singleStagePhases?: PhaseConfig[]; // 单阶段模式的相位
  stages?: StageConfig[]; // 双阶段模式的阶段
  repeatCount: number; // 循环次数
  frameFrequency: number; // 帧频率 (Hz)
  transitions: {
    [key in LUTTransitionType]: {
      phases: PhaseConfig[];
    };
  };
}

// LUTPhaseType 到显示文本的映射（用于表格显示）
const getLUTPhaseTypeTableText = (type: LUTPhaseType): string => {
  switch (type) {
    case LUTPhaseType.VSS:
      return 'S';
    case LUTPhaseType.VSH:
      return 'H';
    case LUTPhaseType.VSL:
      return 'L';
    case LUTPhaseType.VSHR:
      return 'R';
    default:
      return 'S';
  }
};

// LUTPhaseType 到显示文本的映射
const getLUTPhaseTypeText = (type: LUTPhaseType): string => {
  switch (type) {
    case LUTPhaseType.VSS:
      return 'VSS';
    case LUTPhaseType.VSH:
      return 'VSH';
    case LUTPhaseType.VSL:
      return 'VSL';
    case LUTPhaseType.VSHR:
      return 'VSHR';
    default:
      return 'VSS';
  }
};

// LUTPhaseType 到颜色的映射
const getLUTPhaseTypeColor = (type: LUTPhaseType): string => {
  switch (type) {
    case LUTPhaseType.VSS:
      return 'bg-green-500 text-white border-green-600 hover:bg-green-600 shadow-green-500/30';
    case LUTPhaseType.VSH:
      return 'bg-gray-800 text-white border-gray-900 hover:bg-gray-900 shadow-gray-800/30';
    case LUTPhaseType.VSL:
      return 'bg-blue-500 text-white border-blue-600 hover:bg-blue-600 shadow-blue-500/30';
    case LUTPhaseType.VSHR:
      return 'bg-red-500 text-white border-red-600 hover:bg-red-600 shadow-red-500/30';
    default:
      return 'bg-green-500 text-white border-green-600 hover:bg-green-600 shadow-green-500/30';
  }
};

// 获取纯色值用于动态背景
const getLUTPhaseTypeColorValue = (type: LUTPhaseType): { primary: string; secondary: string } => {
  switch (type) {
    case LUTPhaseType.VSS:
      return { primary: '#10b981', secondary: '#059669' }; // green-500, green-600
    case LUTPhaseType.VSH:
      return { primary: '#374151', secondary: '#1f2937' }; // gray-700, gray-800
    case LUTPhaseType.VSL:
      return { primary: '#3b82f6', secondary: '#2563eb' }; // blue-500, blue-600
    case LUTPhaseType.VSHR:
      return { primary: '#ef4444', secondary: '#dc2626' }; // red-500, red-600
    default:
      return { primary: '#10b981', secondary: '#059669' };
  }
};

// 获取下一个 LUTPhaseType
const getNextPhaseType = (current: LUTPhaseType): LUTPhaseType => {
  const types = Object.values(LUTPhaseType).filter(value => typeof value === 'number') as LUTPhaseType[];
  const currentIndex = types.indexOf(current);
  return types[(currentIndex + 1) % types.length];
};

// 获取上一个 LUTPhaseType
const getPrevPhaseType = (current: LUTPhaseType): LUTPhaseType => {
  const types = Object.values(LUTPhaseType).filter(value => typeof value === 'number') as LUTPhaseType[];
  const currentIndex = types.indexOf(current);
  return types[(currentIndex - 1 + types.length) % types.length];
};

// 获取转换类型的背景样式
const getTransitionTypeStyle = (transitionType: LUTTransitionType): string => {
  switch (transitionType) {
    case '1->1':
      return 'bg-black text-white';
    case '0->0':
      return 'bg-white text-black border border-gray-300';
    case '1->0':
      return 'bg-gradient-to-r from-black to-white text-black';
    case '0->1':
      return 'bg-gradient-to-r from-white to-black text-white';
    default:
      return 'bg-gray-200 text-gray-800';
  }
};

// 创建默认的Phase配置
const createDefaultPhase = (id: number): PhaseConfig => ({
  id,
  name: `Phase ${id}`,
  type: LUTPhaseType.VSS,
  frameCount: 0,
});

// 创建默认的Group配置
const createDefaultGroup = (id: number, driverConfig: DriverICConfig): GroupConfig => {
  const defaultPhases = Array.from({ length: driverConfig.group.phase.count }, (_, i) => 
    createDefaultPhase(i + 1)
  );

  // 为每个转换类型创建独立的相位配置
  const createPhasesForTransition = () => 
    Array.from({ length: driverConfig.group.phase.count }, (_, i) => 
      createDefaultPhase(i + 1)
    );

  return {
    id,
    name: `Group ${id}`,
    hasTwoStages: driverConfig.group.phase.hasTwoStages || false,
    singleStagePhases: driverConfig.group.phase.hasTwoStages ? undefined : defaultPhases,
    stages: driverConfig.group.phase.hasTwoStages ? [
      {
        id: 1,
        name: 'Stage 1',
        repeat: 1,
        phases: defaultPhases.slice(0, Math.ceil(defaultPhases.length / 2))
      },
      {
        id: 2,
        name: 'Stage 2', 
        repeat: 1,
        phases: defaultPhases.slice(Math.ceil(defaultPhases.length / 2))
      }
    ] : undefined,
    repeatCount: 0, // 默认循环0次
    frameFrequency: 50, // 默认50Hz
    transitions: {
      '1->1': { phases: createPhasesForTransition() },
      '0->1': { phases: createPhasesForTransition() },
      '1->0': { phases: createPhasesForTransition() },
      '0->0': { phases: createPhasesForTransition() },
    }
  };
};

// 自定义下拉组件
interface CustomSelectProps {
  value: LUTPhaseType;
  onChange: (value: LUTPhaseType) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  disabled: boolean;
  isActive: boolean;
}

function CustomSelect({ value, onChange, onKeyDown, disabled, isActive }: CustomSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0, width: 0 });
  const selectRef = useRef<HTMLDivElement>(null);
  const colorValue = getLUTPhaseTypeColorValue(value);

  // 更新下拉框位置
  const updateDropdownPosition = () => {
    if (selectRef.current) {
      const rect = selectRef.current.getBoundingClientRect();
      setDropdownPosition({
        top: rect.bottom + 4, // 使用视口坐标，不需要加 scrollY
        left: rect.left,      // 使用视口坐标，不需要加 scrollX
        width: rect.width
      });
    }
  };

  // 添加必要的CSS动画（只在第一次渲染时添加）
  useEffect(() => {
    // 检查样式是否已存在
    if (!document.getElementById('custom-select-styles')) {
      const style = document.createElement('style');
      style.id = 'custom-select-styles';
      style.textContent = `
        @keyframes fadeInScale {
          from {
            opacity: 0;
            transform: scaleY(0.8) translateY(-8px);
          }
          to {
            opacity: 1;
            transform: scaleY(1) translateY(0);
          }
        }
      `;
      document.head.appendChild(style);
    }
  }, []);

  // 监听窗口滚动和调整大小
  useEffect(() => {
    if (isOpen) {
      updateDropdownPosition();
      
      const handleScroll = () => {
        updateDropdownPosition();
      };
      const handleResize = () => {
        updateDropdownPosition();
      };
      
      // 监听所有可能的滚动事件，使用 passive 选项提高性能
      document.addEventListener('scroll', handleScroll, { passive: true, capture: true });
      window.addEventListener('scroll', handleScroll, { passive: true });
      window.addEventListener('resize', handleResize, { passive: true });
      
      return () => {
        document.removeEventListener('scroll', handleScroll, true);
        window.removeEventListener('scroll', handleScroll);
        window.removeEventListener('resize', handleResize);
      };
    }
  }, [isOpen]);

  // 点击外部关闭下拉
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (selectRef.current && !selectRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleScrollClose() {
      // 滚动时关闭下拉框以避免位置错乱
      setIsOpen(false);
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      // 监听滚动事件，滚动时自动关闭下拉框
      document.addEventListener('wheel', handleScrollClose, { passive: true });
      
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
        document.removeEventListener('wheel', handleScrollClose);
      };
    } else {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  const handleSelect = (newValue: LUTPhaseType) => {
    onChange(newValue);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setIsOpen(!isOpen);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    } else {
      onKeyDown(e);
    }
  };

  const allTypes = Object.values(LUTPhaseType).filter(v => typeof v === 'number') as LUTPhaseType[];

  return (
    <div 
      ref={selectRef}
      className="relative flex-1 min-w-0"
      style={{ zIndex: isOpen ? 1000 : 'auto' }}
    >
      <button
        type="button"
        onClick={() => {
          if (!disabled) {
            updateDropdownPosition();
            setIsOpen(!isOpen);
          }
        }}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        className={`w-full px-2 py-1 rounded border-2 font-bold text-center text-xs transition-all duration-300 focus:ring-2 focus:ring-primary-200 focus:outline-none disabled:opacity-50 transform hover:scale-105 focus:scale-105 shadow-lg relative flex items-center justify-center ${
          isActive ? getLUTPhaseTypeColor(value) : 'bg-gray-200 text-gray-600 border-gray-300'
        }`}
        style={{
          background: isActive ? `linear-gradient(135deg, ${colorValue.primary}, ${colorValue.secondary})` : undefined,
          boxShadow: isActive ? `0 4px 15px ${colorValue.primary}30` : undefined
        }}
        tabIndex={0}
      >
        <span className="flex-1 text-center">{getLUTPhaseTypeText(value)}</span>
        <span className={`ml-1 transition-transform duration-300 text-xs ${isOpen ? 'rotate-180' : ''}`}>
          ▼
        </span>
      </button>
      
      {isOpen && (
        <div 
          className="fixed bg-white dark:bg-gray-800 border-2 border-gray-200 dark:border-gray-600 rounded shadow-xl overflow-hidden"
          style={{
            zIndex: 10000,
            top: dropdownPosition.top,
            left: dropdownPosition.left,
            width: dropdownPosition.width,
            animation: 'fadeInScale 0.2s ease-out forwards',
            transformOrigin: 'top'
          }}
        >
          {allTypes.map((type) => {
            const typeColorValue = getLUTPhaseTypeColorValue(type);
            return (
              <button
                key={type}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSelect(type);
                }}
                className={`w-full px-3 py-2 text-center text-xs font-bold transition-all duration-200 hover:scale-105 hover:shadow-md border-b border-gray-100 dark:border-gray-600 last:border-b-0 flex items-center justify-center ${
                  value === type ? 'ring-2 ring-blue-500 ring-inset' : ''
                }`}
                style={{
                  background: `linear-gradient(135deg, ${typeColorValue.primary}, ${typeColorValue.secondary})`,
                  color: 'white',
                  boxShadow: `0 2px 8px ${typeColorValue.primary}40`
                }}
              >
                {getLUTPhaseTypeText(type)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function WaveformEditor({ project, onCodeGenerate }: WaveformEditorProps) {
  const driverConfig = SSD1677_CONFIG; // 根据 project.chipModel 选择对应配置
  
  // 创建默认配置
  const createInitialConfig = (): GroupConfig[] => 
    Array.from({ length: driverConfig.group.count }, (_, i) => 
      createDefaultGroup(i + 1, driverConfig)
    );
  
  const [lutConfig, setLutConfig] = useState<GroupConfig[]>(createInitialConfig);

  // 判断 Group 是否活跃（循环次数大于0且有phase帧数不为0）
  const isGroupActive = (group: GroupConfig): boolean => {
    // 如果循环次数为0，则group为休眠状态
    if (group.repeatCount === 0) {
      return false;
    }
    
    if (group.hasTwoStages) {
      return group.stages?.some(stage => 
        stage.phases.some(phase => phase.frameCount > 0)
      ) || false;
    } else {
      return group.singleStagePhases?.some(phase => phase.frameCount > 0) || false;
    }
  };

  // 切换双阶段模式（如果驱动支持）
  // const toggleTwoStageMode = (groupId: number) => {
  //   if (!driverConfig.group.phase.hasTwoStages) return;
    
  //   setLutConfig(prev =>
  //     prev.map(group =>
  //       group.id === groupId ? { ...group, hasTwoStages: !group.hasTwoStages } : group
  //     )
  //   );
  // };

  // 更新Group名称
  const updateGroupName = (groupId: number, newName: string) => {
    setLutConfig(prev =>
      prev.map(group =>
        group.id === groupId ? { ...group, name: newName } : group
      )
    );
  };

  // 更新Group循环次数
  const updateGroupRepeatCount = (groupId: number, newRepeatCount: number) => {
    const clampedRepeatCount = Math.min(Math.max(0, newRepeatCount), 255);
    setLutConfig(prev =>
      prev.map(group =>
        group.id === groupId ? { ...group, repeatCount: clampedRepeatCount } : group
      )
    );
  };

  // 更新Group帧频率
  const updateGroupFrameFrequency = (groupId: number, newFrequency: number) => {
    const clampedFrequency = Math.min(Math.max(1, newFrequency), 1000);
    setLutConfig(prev =>
      prev.map(group =>
        group.id === groupId ? { ...group, frameFrequency: clampedFrequency } : group
      )
    );
  };

  // 更新相位类型
  const updatePhaseType = (
    groupId: number, 
    phaseId: number, 
    newType: LUTPhaseType,
    transitionType: LUTTransitionType
  ) => {
    setLutConfig(prev =>
      prev.map(group => {
        if (group.id !== groupId) return group;

        // 更新特定转换类型的相位配置
        return {
          ...group,
          transitions: {
            ...group.transitions,
            [transitionType]: {
              phases: group.transitions[transitionType].phases.map(phase =>
                phase.id === phaseId ? { ...phase, type: newType } : phase
              )
            }
          }
        };
      })
    );
  };

  // 更新相位帧数
  const updatePhaseFrameCount = (
    groupId: number, 
    phaseId: number, 
    newFrameCount: number,
    stageId?: number
  ) => {
    // 限制到合法范围内
    const clampedFrameCount = Math.min(Math.max(0, newFrameCount), driverConfig.group.phase.frameMax);
    
    setLutConfig(prev =>
      prev.map(group => {
        if (group.id !== groupId) return group;

        if (group.hasTwoStages && stageId !== undefined) {
          return {
            ...group,
            stages: group.stages?.map(stage =>
              stage.id === stageId
                ? {
                    ...stage,
                    phases: stage.phases.map(phase =>
                      phase.id === phaseId ? { ...phase, frameCount: clampedFrameCount } : phase
                    )
                  }
                : stage
            ) || []
          };
        } else {
          return {
            ...group,
            singleStagePhases: group.singleStagePhases?.map(phase =>
              phase.id === phaseId ? { ...phase, frameCount: clampedFrameCount } : phase
            ) || []
          };
        }
      })
    );
  };

  // 更新Stage重复次数
  // const updateStageRepeat = (groupId: number, stageId: number, newRepeat: number) => {
  //   const clampedRepeat = Math.min(Math.max(1, newRepeat), driverConfig.group.phase.stages?.repeatMax || 255);
    
  //   setLutConfig(prev =>
  //     prev.map(group =>
  //       group.id === groupId
  //         ? {
  //             ...group,
  //             stages: group.stages?.map(stage =>
  //               stage.id === stageId ? { ...stage, repeat: clampedRepeat } : stage
  //             ) || []
  //           }
  //         : group
  //     )
  //   );
  // };

  // 处理键盘事件
  const handleKeyDown = (
    e: React.KeyboardEvent,
    groupId: number,
    phaseId: number,
    currentType: LUTPhaseType,
    transitionType: LUTTransitionType
  ) => {
    if (e.key === 'Enter' || e.key === 'ArrowRight') {
      e.preventDefault();
      updatePhaseType(groupId, phaseId, getNextPhaseType(currentType), transitionType);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      updatePhaseType(groupId, phaseId, getPrevPhaseType(currentType), transitionType);
    }
  };

  // 计算统计信息
  const stats = useMemo(() => {
    const activeGroups = lutConfig.filter(isGroupActive);
    let totalPhases = 0;
    let totalFrames = 0;

    lutConfig.forEach(group => {
      if (group.hasTwoStages) {
        group.stages?.forEach(stage => {
          const stageFrames = stage.phases.reduce((sum, phase) => sum + phase.frameCount, 0);
          totalFrames += stageFrames * stage.repeat;
          totalPhases += stage.phases.length * stage.repeat;
        });
      } else {
        totalFrames += group.singleStagePhases?.reduce((sum, phase) => sum + phase.frameCount, 0) || 0;
        totalPhases += group.singleStagePhases?.length || 0;
      }
    });

    return {
      totalGroups: lutConfig.length,
      activeGroups: activeGroups.length,
      totalPhases,
      totalFrames,
    };
  }, [lutConfig]);

  return (
    <div className="space-y-6">
      {/* 头部控制栏 */}
      <div className="flex justify-between items-center">
        <div>
          <h3 className="text-lg font-semibold text-foreground">
            E-ink LUT 波形编辑器
          </h3>
          <p className="text-small text-default-500 mt-1">
            {project.name} - {driverConfig.name} ({driverConfig.group.count} Groups)
          </p>
        </div>
        <div className="flex gap-3">
          <Button
            variant="flat"
            size="sm"
            onClick={() => {/* TODO: 导入配置 */}}
          >
            导入配置
          </Button>
          <Button
            color="primary"
            size="sm"
            onClick={() => onCodeGenerate('// TODO: Generate C Code')}
          >
            生成C代码
          </Button>
        </div>
      </div>

      {/* 统计信息 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6 bg-default-50 rounded-xl">
        <div className="text-center group hover:scale-105 transition-transform duration-200">
          <div className="text-xl font-bold text-blue-600 dark:text-blue-400">{stats.totalGroups}</div>
          <div className="text-xs text-default-500 group-hover:text-blue-500 transition-colors">总 Groups</div>
        </div>
        <div className="text-center group hover:scale-105 transition-transform duration-200">
          <div className="text-xl font-bold text-green-600 dark:text-green-400">{stats.activeGroups}</div>
          <div className="text-xs text-default-500 group-hover:text-green-500 transition-colors">活跃 Groups</div>
        </div>
        <div className="text-center group hover:scale-105 transition-transform duration-200">
          <div className="text-xl font-bold text-purple-600 dark:text-purple-400">{stats.totalPhases}</div>
          <div className="text-xs text-default-500 group-hover:text-purple-500 transition-colors">总相位数</div>
        </div>
        <div className="text-center group hover:scale-105 transition-transform duration-200">
          <div className="text-xl font-bold text-orange-600 dark:text-orange-400">{stats.totalFrames}</div>
          <div className="text-xs text-default-500 group-hover:text-orange-500 transition-colors">总帧数</div>
        </div>
      </div>

      {/* 现代化 LUT 配置界面 */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {lutConfig.map((group) => {
          const isActive = isGroupActive(group);
          return (
            <Card key={group.id} className={`transition-all duration-300 hover:shadow-xl min-w-0 ${
              isActive 
                ? 'border-2 border-primary-300 bg-gradient-to-br from-primary-50 to-primary-100/50 dark:from-primary-900/20 dark:to-primary-800/10' 
                : 'border border-default-200 bg-gradient-to-br from-default-50 to-default-100/50 opacity-90 hover:opacity-100'
            }`} style={{ overflow: 'visible' }}>
              <CardBody className="p-3 space-y-3 min-w-0" style={{ overflow: 'visible' }}>
                {/* Group 头部 */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`relative w-3 h-3 rounded-full transition-all duration-300 ${
                      isActive ? 'bg-gradient-to-r from-green-400 to-green-600 shadow-lg shadow-green-400/30' : 'bg-gray-400'
                    }`}>
                      {isActive && (
                        <div className="absolute inset-0 rounded-full bg-green-400 animate-ping opacity-30"></div>
                      )}
                    </div>
                    <Input
                      size="sm"
                      value={group.name}
                      onChange={(e) => updateGroupName(group.id, e.target.value)}
                      className="w-20"
                      classNames={{
                        input: "font-bold text-sm",
                        inputWrapper: "bg-transparent border-0 shadow-none hover:bg-default-100/50 transition-colors"
                      }}
                    />
                  </div>
                  <div className={`px-2 py-1 rounded-full text-xs font-semibold transition-all duration-300 ${
                    isActive 
                      ? 'bg-gradient-to-r from-green-500 to-green-600 text-white shadow-md' 
                      : 'bg-gray-200 text-gray-600'
                  }`}>
                    {isActive ? '活跃' : '休眠'}
                  </div>
                </div>

                {/* Phase 帧数控制 */}
                <div className="flex gap-1 min-w-0 flex-nowrap overflow-x-auto">
                  {group.singleStagePhases?.map((phase) => (
                    <div key={phase.id} className="flex-1 min-w-0">
                      <Input
                        size="sm"
                        type="text"
                        value={phase.frameCount.toString()}
                        onChange={(e) => {
                          const value = parseInt(e.target.value) || 0;
                          updatePhaseFrameCount(group.id, phase.id, value);
                        }}
                        className="w-full"
                        classNames={{
                          input: "text-center font-semibold text-xs [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                          inputWrapper: "border-2 hover:border-primary-300 transition-colors h-7 min-w-0"
                        }}
                      />
                    </div>
                  ))}
                </div>

                {/* LUT 转换配置 */}
                <div className="space-y-2" style={{ overflow: 'visible' }}>
                  {(['1->1', '0->1', '1->0', '0->0'] as const).map((transitionType) => (
                    <div key={transitionType} className="bg-default-50/50 border border-default-200 rounded-lg p-2 space-y-2 transition-all duration-200 hover:shadow-sm" style={{ overflow: 'visible' }}>
                      <div className="flex items-center justify-center">
                        <div className={`px-4 py-1 rounded-md text-xs font-bold text-center transition-all duration-200 shadow-sm w-48 ${getTransitionTypeStyle(transitionType)}`}>
                          {transitionType}
                        </div>
                      </div>
                      
                      <div className="flex gap-1 min-w-0 flex-nowrap">
                        {group.transitions[transitionType].phases.map((phase, phaseIndex) => (
                          <CustomSelect
                            key={`${transitionType}-${phaseIndex}`}
                            value={phase.type}
                            onChange={(newType) => updatePhaseType(group.id, phase.id, newType, transitionType)}
                            onKeyDown={(e) => handleKeyDown(e, group.id, phase.id, phase.type, transitionType)}
                            disabled={!isActive}
                            isActive={isActive}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {/* 循环次数和频率设置 */}
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    size="sm"
                    type="number"
                    value={group.repeatCount.toString()}
                    onChange={(e) => updateGroupRepeatCount(group.id, parseInt(e.target.value) || 0)}
                    min={0}
                    max={255}
                    label="循环次数"
                    labelPlacement="outside"
                    classNames={{
                      input: "text-center font-semibold",
                      inputWrapper: "border-2 hover:border-primary-300 transition-colors",
                      label: "text-xs font-medium text-default-600"
                    }}
                  />
                  <Input
                    size="sm"
                    type="number"
                    value={group.frameFrequency.toString()}
                    onChange={(e) => updateGroupFrameFrequency(group.id, parseInt(e.target.value) || 50)}
                    min={1}
                    max={1000}
                    label="帧频率 (Hz)"
                    labelPlacement="outside"
                    classNames={{
                      input: "text-center font-semibold",
                      inputWrapper: "border-2 hover:border-primary-300 transition-colors",
                      label: "text-xs font-medium text-default-600"
                    }}
                    endContent={
                      <span className="text-xs text-default-400">Hz</span>
                    }
                  />
                </div>

                {/* Group 统计信息 */}
                <div className="border-t border-default-200 pt-4">
                  <div className="grid grid-cols-3 gap-4 text-center">
                    <div className="space-y-1">
                      <div className="text-lg font-bold text-blue-600">
                        {group.singleStagePhases?.reduce((sum, phase) => sum + phase.frameCount, 0) || 0}
                      </div>
                      <div className="text-xs text-default-500">总帧数</div>
                    </div>
                    <div className="space-y-1">
                      <div className="text-lg font-bold text-purple-600">
                        {group.singleStagePhases?.filter(phase => phase.frameCount > 0).length || 0}
                      </div>
                      <div className="text-xs text-default-500">活跃相位</div>
                    </div>
                    <div className="space-y-1">
                      <div className="text-lg font-bold text-orange-600">
                        {Math.round(((group.singleStagePhases?.reduce((sum, phase) => sum + phase.frameCount, 0) || 0) / group.frameFrequency) * 1000)} ms
                      </div>
                      <div className="text-xs text-default-500">持续时间</div>
                    </div>
                  </div>
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>

      {/* 现代化电压图例和快捷操作 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 电压类型图例 */}
        <Card className="border border-default-200 shadow-md">
          <CardBody className="p-6">
            <div className="flex items-center gap-2 mb-4">
              <h3 className="font-bold text-lg text-foreground flex items-center gap-2">
                <div className="w-3 h-3 bg-gradient-to-r from-blue-500 to-purple-500 rounded-full"></div>
                电压类型图例
              </h3>
              <div className="flex-1 h-px bg-gradient-to-r from-default-300 to-transparent"></div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {Object.values(LUTPhaseType)
                .filter(value => typeof value === 'number')
                .map(value => (
                <div key={value} className="group hover:scale-105 transition-all duration-200 cursor-pointer">
                  <div className="flex items-center gap-3 p-3 rounded-xl border-2 border-transparent hover:border-primary-200 bg-gradient-to-r from-default-50 to-default-100/50">
                    <div className={`w-8 h-8 rounded-lg border-2 flex items-center justify-center font-bold text-sm shadow-md transition-all duration-200 group-hover:scale-110 ${getLUTPhaseTypeColor(value as LUTPhaseType)}`}>
                      {getLUTPhaseTypeTableText(value as LUTPhaseType)}
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-default-700">
                        {getLUTPhaseTypeText(value as LUTPhaseType)}
                      </div>
                      <div className="text-xs text-default-500">
                        电压状态 {getLUTPhaseTypeTableText(value as LUTPhaseType)}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>

        {/* 快捷操作面板 */}
        <Card className="border border-default-200 shadow-md">
          <CardBody className="p-6">
            <div className="flex items-center gap-2 mb-4">
              <h3 className="font-bold text-lg text-foreground flex items-center gap-2">
                <div className="w-3 h-3 bg-gradient-to-r from-orange-500 to-red-500 rounded-full"></div>
                快捷操作
              </h3>
              <div className="flex-1 h-px bg-gradient-to-r from-default-300 to-transparent"></div>
            </div>
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Button
                  variant="flat"
                  size="sm"
                  className="h-12 bg-gradient-to-r from-blue-50 to-blue-100 hover:from-blue-100 hover:to-blue-200 border border-blue-200 text-blue-700 font-medium"
                  onClick={() => {
                    // TODO: 重置所有 Group 到默认值
                    setLutConfig(createInitialConfig());
                  }}
                >
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-xs">重置全部</span>
                    <span className="text-xs opacity-70">恢复默认</span>
                  </div>
                </Button>
                <Button
                  variant="flat"
                  size="sm"
                  className="h-12 bg-gradient-to-r from-green-50 to-green-100 hover:from-green-100 hover:to-green-200 border border-green-200 text-green-700 font-medium"
                  onClick={() => {
                    // TODO: 复制当前配置
                    console.log('复制配置:', lutConfig);
                  }}
                >
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-xs">复制配置</span>
                    <span className="text-xs opacity-70">到剪贴板</span>
                  </div>
                </Button>
              </div>

              {/* 键盘快捷键说明 */}
              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-default-700">键盘快捷键</h4>
                <div className="space-y-1 text-xs text-default-600">
                  <div className="flex justify-between items-center p-2 bg-default-50 rounded-lg">
                    <span>切换电压类型</span>
                    <div className="flex gap-1">
                      <kbd className="px-2 py-1 bg-default-200 rounded text-xs">Enter</kbd>
                      <kbd className="px-2 py-1 bg-default-200 rounded text-xs">→</kbd>
                    </div>
                  </div>
                  <div className="flex justify-between items-center p-2 bg-default-50 rounded-lg">
                    <span>反向切换</span>
                    <kbd className="px-2 py-1 bg-default-200 rounded text-xs">←</kbd>
                  </div>
                  <div className="flex justify-between items-center p-2 bg-default-50 rounded-lg">
                    <span>聚焦输入框</span>
                    <kbd className="px-2 py-1 bg-default-200 rounded text-xs">Tab</kbd>
                  </div>
                </div>
              </div>
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
