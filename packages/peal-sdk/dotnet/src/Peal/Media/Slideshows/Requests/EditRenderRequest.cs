using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record EditRenderRequest
{
    /// <summary>
    /// The edit, a JSON object in the composition service's Edit format (https://shotstack.io/docs/api/#tocs_edit). The server checks it against that service's schema and Peal's rules.
    /// </summary>
    [JsonPropertyName("edit")]
    public Dictionary<string, object?> Edit { get; set; } = new Dictionary<string, object?>();

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
