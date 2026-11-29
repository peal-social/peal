using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record DisconnectProviderAssistantRequest
{
    /// <summary>
    /// The provider, by its name in Peal's catalogue.
    /// </summary>
    [JsonIgnore]
    public required AiProvider Provider { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
