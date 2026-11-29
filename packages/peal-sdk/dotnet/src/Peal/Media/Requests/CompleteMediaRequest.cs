using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record CompleteMediaRequest
{
    /// <summary>
    /// The media's id, as `media.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string MediaId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
