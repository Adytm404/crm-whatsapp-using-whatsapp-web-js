import React from 'react';
import { channelMeta } from '../utils/channels';

// Brand icon of a channel. Pass title="" when a visible label sits next to it.
const ChannelIcon = ({ channel = 'whatsapp', size = 14, style, title }) => {
  const meta = channelMeta(channel);
  const { Icon } = meta;
  const label = title === undefined ? meta.label : title;
  return (
    <Icon
      size={size}
      color={meta.color}
      style={{ flexShrink: 0, ...style }}
      title={label || undefined}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    />
  );
};

export default ChannelIcon;
